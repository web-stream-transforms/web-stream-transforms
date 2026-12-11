import { assertOptionsObject, assertReadableStreamSource } from "./validation.js";

/** The chunk type emitted by a readable stream type. */
export type ChunkOf<Source> = Source extends ReadableStream<infer Chunk> ? Chunk : never;

/** Options for {@link zip}. */
export interface ZipOptions<Chunk> {
  /** Queuing strategy for the zipped readable side. Pull rounds are driven
   * by this strategy's demand: a new round of reads starts only when the
   * output wants another tuple. A custom `size()` is expected to be a pure
   * function returning a finite non-negative number; it is called twice
   * per tuple (once to validate the result before enqueueing, once by the
   * platform), and a throwing or invalid result errors the output with
   * that failure (a `RangeError` for an invalid result) and cancels the
   * inputs with it.
   */
  readableStrategy?: QueuingStrategy<Chunk>
}

/** Options for {@link concat}. */
export interface ConcatOptions<Chunk> {
  /** Queuing strategy for the concatenated readable side. Chunks are read
   * from the current input only when this strategy signals demand. A custom
   * `size()` is expected to be a pure function returning a finite
   * non-negative number; it is called twice per chunk (once to validate
   * the result before enqueueing, once by the platform), and a throwing or
   * invalid result errors the output with that failure (a `RangeError` for
   * an invalid result) and cancels the inputs with it.
   */
  readableStrategy?: QueuingStrategy<Chunk>
}

type Reader = ReadableStreamDefaultReader<unknown>;

interface MultiInputState {
  readers: Reader[]
  pendingReads: (Promise<ReadableStreamReadResult<unknown>> | undefined)[]
  terminated: boolean
  /** Settles once the termination cleanup cancellations have settled.
   * Recorded at termination so an output cancellation that arrives after
   * termination (possible while queued chunks remain after `close()`)
   * waits for the same cleanup instead of cancelling inputs twice.
   */
  cleanup: Promise<void>
}

/** Validates the shared `zip` / `concat` arguments and snapshots the source
 * list and the readable strategy (each property is read exactly once).
 * Runs before any reader is acquired, so a validation failure leaves every
 * source neither locked nor cancelled.
 */
function prepareSources(
  sources: unknown,
  options: { readableStrategy?: unknown } | undefined,
): {
  list: ReadableStream<unknown>[]
  readableStrategy: QueuingStrategy<unknown> | undefined
  sizeAlgorithm: ((chunk: unknown) => number) | undefined
} {
  if (!Array.isArray(sources)) {
    throw new TypeError("sources must be an array of ReadableStreams");
  }
  if (sources.length === 0) {
    throw new RangeError("sources must contain at least one stream");
  }
  const list: ReadableStream<unknown>[] = [];
  const seen = new Set<unknown>();
  for (let index = 0; index < sources.length; index++) {
    let source: unknown;
    try {
      source = sources[index];
    }
    catch {
      throw new TypeError("sources must be an array of ReadableStreams");
    }
    assertReadableStreamSource(source, `sources[${index}]`);
    if (seen.has(source)) {
      throw new TypeError("sources must not contain the same stream more than once");
    }
    seen.add(source);
    list.push(source as ReadableStream<unknown>);
  }
  let readableStrategy: QueuingStrategy<unknown> | undefined;
  if (options !== undefined) {
    assertOptionsObject(options);
    try {
      readableStrategy = options.readableStrategy as QueuingStrategy<unknown> | undefined;
    }
    catch {
      throw new TypeError("options must be an object");
    }
  }
  // Snapshot the strategy's properties (each read exactly once) and pass
  // the snapshot to the ReadableStream constructor, so the size function
  // validated before enqueueing is the same one the platform calls, even
  // if the caller's strategy object is mutated or has unstable getters.
  // A non-object strategy is passed through untouched for the constructor
  // to reject.
  let sizeAlgorithm: ((chunk: unknown) => number) | undefined;
  if (
    readableStrategy !== undefined
    && readableStrategy !== null
    && (typeof readableStrategy === "object" || typeof readableStrategy === "function")
  ) {
    let highWaterMark: number | undefined;
    let size: QueuingStrategy<unknown>["size"];
    try {
      highWaterMark = readableStrategy.highWaterMark;
      size = readableStrategy.size;
    }
    catch {
      throw new TypeError("options must be an object");
    }
    const snapshot: QueuingStrategy<unknown> = {};
    if (highWaterMark !== undefined) {
      snapshot.highWaterMark = highWaterMark;
    }
    if (size !== undefined) {
      snapshot.size = size;
    }
    readableStrategy = snapshot;
    if (typeof size === "function") {
      sizeAlgorithm = size;
    }
  }
  return { list, readableStrategy, sizeAlgorithm };
}

/** Structural reader check, so a non-standard `getReader()` result is
 * rejected instead of failing later inside the state machine.
 */
function isReader(value: unknown): value is Reader {
  try {
    if (typeof value !== "object" || value === null) {
      return false;
    }
    const candidate = value as { read?: unknown, cancel?: unknown, releaseLock?: unknown };
    return typeof candidate.read === "function"
      && typeof candidate.cancel === "function"
      && typeof candidate.releaseLock === "function";
  }
  catch {
    return false;
  }
}

/** Releases a reader lock, swallowing failures from non-standard readers so
 * cleanup never masks the determined outcome.
 */
function releaseQuietly(reader: Reader): void {
  try {
    reader.releaseLock();
  }
  catch {
    // A throwing releaseLock (only possible for a non-standard reader)
    // must not mask the determined outcome.
  }
}

/** Acquires a reader for every source. If acquisition fails partway, the
 * readers acquired so far are released without cancelling their sources,
 * restoring the original state, and the failure is rethrown.
 */
function acquireReaders(list: readonly ReadableStream<unknown>[]): Reader[] {
  const readers: Reader[] = [];
  try {
    for (let index = 0; index < list.length; index++) {
      const reader: unknown = (list[index] as ReadableStream<unknown>).getReader();
      if (!isReader(reader)) {
        throw new TypeError(`sources[${index}] must be a ReadableStream`);
      }
      readers.push(reader);
    }
  }
  catch (error) {
    for (const reader of readers) {
      releaseQuietly(reader);
    }
    throw error;
  }
  return readers;
}

/** Cancels one input reader and releases its lock once both the pending
 * read (if any) and the cancellation have settled. Cancellation failure is
 * swallowed: it never replaces the output's determined close or error
 * reason, and never surfaces as an unhandled rejection. The returned
 * promise resolves once cancellation has settled, successfully or not.
 * Note that the lock release is premised on the cancellation settling; a
 * source whose cancellation never settles keeps its lock.
 */
function cancelReader(state: MultiInputState, index: number, reason: unknown): Promise<void> {
  const reader = state.readers[index] as Reader;
  let cancelPromise: Promise<unknown>;
  try {
    cancelPromise = Promise.resolve(reader.cancel(reason));
  }
  catch {
    // A synchronously throwing cancel (only possible for a non-standard
    // reader) is treated like a failed cancellation and swallowed.
    cancelPromise = Promise.resolve();
  }
  const pending = state.pendingReads[index];
  void Promise.allSettled(pending === undefined ? [cancelPromise] : [pending, cancelPromise])
    .then(() => {
      releaseQuietly(reader);
    });
  return cancelPromise.then(
    () => undefined,
    () => undefined,
  );
}

/** Snapshots a read result, rejecting results from non-standard readers
 * that are not objects or whose properties throw, so the state machines
 * only ever handle plain `{ done, value }` shapes.
 */
function snapshotReadResult(
  result: ReadableStreamReadResult<unknown>,
): ReadableStreamReadResult<unknown> {
  if (typeof result !== "object" || result === null) {
    throw new TypeError("source must be a ReadableStream");
  }
  const { done, value } = result;
  return done ? { done: true, value: undefined } : { done: false, value };
}

/** Enqueues a chunk, pre-validating the readable strategy's `size()` so a
 * throwing or invalid size errors the output deterministically instead of
 * relying on platform behavior when `enqueue` itself throws after the
 * chunk may already have been delivered to a pending read. The size
 * function is therefore called twice per chunk (once here, once by the
 * platform) and is expected to be pure, as queuing strategy sizes are.
 * Returns the failure, if any, for the caller to terminate with.
 */
function enqueueChunk(
  controller: ReadableStreamDefaultController<unknown>,
  chunk: unknown,
  sizeAlgorithm: ((chunk: unknown) => number) | undefined,
): { ok: true } | { ok: false, error: unknown } {
  try {
    if (sizeAlgorithm !== undefined) {
      const size = sizeAlgorithm(chunk);
      if (typeof size !== "number" || !Number.isFinite(size) || size < 0) {
        throw new RangeError(
          "readableStrategy.size() must return a finite non-negative number",
        );
      }
    }
    controller.enqueue(chunk);
    return { ok: true };
  }
  catch (error) {
    return { ok: false, error };
  }
}

/** Combines multiple source streams into one stream of tuples, taking one
 * chunk from each input per tuple (like `Iterator.zip` and Python's `zip`).
 *
 * The sources are given as a single array (not variadic arguments) so that
 * options can grow non-breakingly. The tuple type is inferred from the
 * sources; at least one source is required, which the type also enforces,
 * so a variable-length array must be typed as a tuple (or cast) to be
 * passed. Each emitted tuple is a newly created mutable array.
 *
 * All sources are locked when `zip` is called, and every source must not
 * already be locked. Invalid arguments throw synchronously (`TypeError`
 * for a non-array `sources`, a non-stream or locked or duplicated element,
 * or invalid options; `RangeError` for an empty `sources` array or an
 * invalid `readableStrategy.highWaterMark`) before any source is locked
 * or cancelled.
 *
 * Termination: each pull round starts a read on every input simultaneously
 * and holds at most one chunk per input, so memory use is bounded by the
 * number of inputs plus the output queue. The first input to finish ends
 * the output (shortest semantics): the remaining inputs are cancelled with
 * an `undefined` reason and any surplus chunk already read from them is
 * discarded. The first input to error cancels the remaining inputs with
 * that error as the reason and errors the output with the same reason.
 * Cancelling the output cancels every input with the cancellation reason,
 * and the output's cancellation settles only after every input
 * cancellation has settled (a failed input cancellation does not reject
 * it). Input locks are released once each input's pending read and
 * cancellation have settled, which can be after the output has closed or
 * errored; a source whose cancellation never settles keeps its lock.
 *
 * Limitation: zipping the two outputs of `partition` can deadlock or grow
 * the partition's buffer without bound when chunks are routed unevenly,
 * because `zip` reads at most one chunk per input per tuple and does not
 * start the next round until a tuple is complete, while the faster branch
 * keeps producing. That combination is not guaranteed safe; size
 * `maxBufferedChunks` accordingly if it is used.
 */
export function zip<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the constraint must accept streams of any chunk type
  Sources extends readonly [ReadableStream<any>, ...ReadableStream<any>[]],
>(
  sources: Sources,
  options?: ZipOptions<{ -readonly [K in keyof Sources]: ChunkOf<Sources[K]> }>,
): ReadableStream<{ -readonly [K in keyof Sources]: ChunkOf<Sources[K]> }> {
  const { list, readableStrategy, sizeAlgorithm } = prepareSources(sources, options);
  const state: MultiInputState = {
    readers: [],
    pendingReads: [],
    terminated: false,
    cleanup: Promise.resolve(),
  };
  let resolveRound: (() => void) | undefined;

  const cancelOthers = (except: number, reason: unknown): void => {
    const cancels: Promise<void>[] = [];
    for (let index = 0; index < state.readers.length; index++) {
      if (index !== except) {
        cancels.push(cancelReader(state, index, reason));
      }
    }
    state.cleanup = Promise.allSettled(cancels).then(() => undefined);
  };

  const stream = new ReadableStream<unknown[]>({
    pull(controller) {
      if (state.terminated) {
        // Only reachable when reader acquisition failed after the stream
        // was constructed and the scheduled pull still runs on the
        // discarded stream.
        return;
      }
      return new Promise<void>((resolve) => {
        resolveRound = resolve;
        const values: unknown[] = Array.from({ length: state.readers.length });
        let remaining = state.readers.length;
        let decided = false;
        const finishRound = (): void => {
          resolveRound = undefined;
          resolve();
        };
        state.readers.forEach((reader, index) => {
          let readPromise: Promise<ReadableStreamReadResult<unknown>>;
          try {
            readPromise = Promise.resolve(reader.read()).then(snapshotReadResult);
          }
          catch (error) {
            // A synchronously throwing read (only possible for a
            // non-standard reader) is treated as a rejected read, keeping
            // the original thrown value as the rejection reason.
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            readPromise = Promise.reject(error);
          }
          state.pendingReads[index] = readPromise;
          readPromise.then(
            (result) => {
              if (decided || state.terminated) {
                return;
              }
              if (result.done) {
                decided = true;
                state.terminated = true;
                releaseQuietly(reader);
                cancelOthers(index, undefined);
                controller.close();
                finishRound();
                return;
              }
              values[index] = result.value;
              remaining -= 1;
              if (remaining === 0) {
                decided = true;
                const outcome = enqueueChunk(controller, values, sizeAlgorithm);
                if (!outcome.ok && !state.terminated) {
                  state.terminated = true;
                  cancelOthers(-1, outcome.error);
                  controller.error(outcome.error);
                }
                finishRound();
              }
            },
            (error: unknown) => {
              if (decided || state.terminated) {
                return;
              }
              decided = true;
              state.terminated = true;
              releaseQuietly(reader);
              cancelOthers(index, error);
              controller.error(error);
              finishRound();
            },
          );
        });
      });
    },
    cancel(reason) {
      if (state.terminated) {
        // Termination already cancelled the inputs; this cancellation
        // arrived while queued tuples remained after close(). Wait for
        // the same cleanup instead of cancelling inputs twice.
        return state.cleanup;
      }
      state.terminated = true;
      resolveRound?.();
      resolveRound = undefined;
      const cancels = state.readers.map((_, index) => cancelReader(state, index, reason));
      state.cleanup = Promise.allSettled(cancels).then(() => undefined);
      return state.cleanup;
    },
  }, readableStrategy);
  try {
    // Readers are acquired synchronously, before the constructed stream's
    // first pull can run (pull is invoked asynchronously after
    // construction). Constructing the stream first also means an invalid
    // readable strategy throws before any source is locked.
    state.readers = acquireReaders(list);
  }
  catch (error) {
    state.terminated = true;
    throw error;
  }
  return stream as ReadableStream<{ -readonly [K in keyof Sources]: ChunkOf<Sources[K]> }>;
}

/** Concatenates multiple source streams into one stream, emitting every
 * chunk of the first input, then every chunk of the second, and so on.
 *
 * The sources are given as a single array (not variadic arguments) so that
 * options can grow non-breakingly. The chunk type is the union of the
 * inputs' chunk types; at least one source is required, which the type
 * also enforces, so a variable-length array must be typed as a tuple (or
 * cast) to be passed.
 *
 * Readers for all sources are acquired when `concat` is called, so later
 * inputs are locked from the start even though they are not read until
 * every earlier input has finished. Every source must not already be
 * locked. Invalid arguments throw synchronously (`TypeError` for a
 * non-array `sources`, a non-stream or locked or duplicated element, or
 * invalid options; `RangeError` for an empty `sources` array) before any
 * source is locked or cancelled.
 *
 * Only the current input is read, one chunk per pull, so backpressure from
 * the output applies directly to it. Empty inputs are skipped within the
 * same pull. When the current input errors, the not-yet-read inputs are
 * cancelled with that error as the reason and the output errors with the
 * same reason. Cancelling the output cancels the current and remaining
 * inputs with the cancellation reason, and the output's cancellation
 * settles only after every input cancellation has settled (a failed input
 * cancellation does not reject it). Each input's lock is released when it
 * finishes, or once its pending read and cancellation have settled; a
 * source whose cancellation never settles keeps its lock.
 */
export function concat<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the constraint must accept streams of any chunk type
  Sources extends readonly [ReadableStream<any>, ...ReadableStream<any>[]],
>(
  sources: Sources,
  options?: ConcatOptions<ChunkOf<Sources[number]>>,
): ReadableStream<ChunkOf<Sources[number]>> {
  const { list, readableStrategy, sizeAlgorithm } = prepareSources(sources, options);
  const state: MultiInputState = {
    readers: [],
    pendingReads: [],
    terminated: false,
    cleanup: Promise.resolve(),
  };
  let current = 0;

  const cancelFrom = (from: number, reason: unknown): Promise<void> => {
    const cancels: Promise<void>[] = [];
    for (let index = from; index < state.readers.length; index++) {
      cancels.push(cancelReader(state, index, reason));
    }
    state.cleanup = Promise.allSettled(cancels).then(() => undefined);
    return state.cleanup;
  };

  const stream = new ReadableStream<unknown>({
    async pull(controller) {
      if (state.terminated) {
        // Only reachable when reader acquisition failed after the stream
        // was constructed and the scheduled pull still runs on the
        // discarded stream.
        return;
      }
      while (!state.terminated) {
        if (current >= state.readers.length) {
          state.terminated = true;
          controller.close();
          return;
        }
        const index = current;
        const reader = state.readers[index] as Reader;
        let result: ReadableStreamReadResult<unknown>;
        try {
          const readPromise = Promise.resolve(reader.read()).then(snapshotReadResult);
          state.pendingReads[index] = readPromise;
          result = await readPromise;
        }
        catch (error) {
          if (state.terminated) {
            return;
          }
          state.terminated = true;
          releaseQuietly(reader);
          void cancelFrom(index + 1, error);
          controller.error(error);
          return;
        }
        if (state.terminated) {
          return;
        }
        if (result.done) {
          current += 1;
          releaseQuietly(reader);
          continue;
        }
        const outcome = enqueueChunk(controller, result.value, sizeAlgorithm);
        if (!outcome.ok && !state.terminated) {
          state.terminated = true;
          void cancelFrom(index, outcome.error);
          controller.error(outcome.error);
        }
        return;
      }
    },
    cancel(reason) {
      if (state.terminated) {
        // Termination already cancelled the inputs; this cancellation
        // arrived while queued chunks remained after close(). Wait for
        // the same cleanup instead of cancelling inputs twice.
        return state.cleanup;
      }
      state.terminated = true;
      return cancelFrom(current, reason);
    },
  }, readableStrategy);
  try {
    // See zip: readers are acquired synchronously after construction, so
    // an invalid readable strategy throws before any source is locked.
    state.readers = acquireReaders(list);
  }
  catch (error) {
    state.terminated = true;
    throw error;
  }
  return stream as ReadableStream<ChunkOf<Sources[number]>>;
}
