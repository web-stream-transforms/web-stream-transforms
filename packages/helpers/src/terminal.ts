import { assertOptionsObject, assertPositiveSafeInteger } from "./validation.js";

/** Options shared by the terminal (stream-consuming) functions. */
export interface TerminalOptions {
  /** Aborts consumption when signalled. The returned promise rejects with
   * `signal.reason`, the source is cancelled with that reason, and the
   * cancellation is started but not awaited, so a source that never settles
   * its cancellation cannot hang the rejection. An already-aborted signal
   * rejects without reading any chunk, but still cancels the source.
   */
  signal?: AbortSignal
  /** Called synchronously, at most once, when cancelling the source fails
   * (early termination, callback failure, `maxItems` overflow, or abort).
   * Cancellation failure never replaces the already-determined result: the
   * returned promise still resolves or rejects with its original outcome,
   * and this callback is the only notification. It may be called after the
   * returned promise has settled, because cancellation completion is not
   * awaited. Errors thrown or rejected by this callback are swallowed.
   * When omitted, cancellation failures are silently ignored.
   */
  onCancelError?: (error: unknown) => void
}

/** Options for {@link toArray}. */
export interface ToArrayOptions extends TerminalOptions {
  /** Maximum number of chunks to collect. When the (`maxItems` + 1)-th chunk
   * arrives, it is not retained, the returned promise rejects with a
   * `RangeError`, and the source is cancelled with that error as the reason.
   * A stream ending with exactly `maxItems` chunks succeeds. Defaults to
   * `undefined`, meaning collected chunks are not limited; because
   * `toArray` retains every chunk, do not use it on large or unbounded
   * streams without this limit. Must be a positive safe integer when
   * specified.
   */
  maxItems?: number
}

type Outcome<Result> = { done: true, value: Result } | { done: false };

const CONTINUE: Outcome<never> = { done: false };

interface TerminalHandler<Chunk, Result> {
  onChunk: (chunk: Chunk, index: number) => Outcome<Result> | PromiseLike<Outcome<Result>>
  onDone: () => Result
}

/** Sentinel distinguishing "no callback" (`toArray`) from a callback
 * argument that was explicitly passed as `undefined`, which is invalid.
 */
const NO_CALLBACK = Symbol("no callback");

interface TerminalSnapshot {
  signal: AbortSignal | undefined
  onCancelError: ((error: unknown) => void) | undefined
  maxItems: number | undefined
}

/** Structural `ReadableStream` check: cross-realm streams (another `vm`
 * context or iframe) are accepted, so this deliberately avoids
 * `instanceof ReadableStream`. A throwing getter is treated as a malformed
 * source and normalized to `TypeError`.
 */
function assertSource(source: unknown): void {
  let getReader: unknown;
  let locked: unknown;
  try {
    if (typeof source === "object" && source !== null) {
      getReader = (source as { getReader?: unknown }).getReader;
      locked = (source as { locked?: unknown }).locked;
    }
  }
  catch {
    throw new TypeError("source must be a ReadableStream");
  }
  if (typeof getReader !== "function") {
    throw new TypeError("source must be a ReadableStream");
  }
  if (locked === true) {
    throw new TypeError("source must not be locked");
  }
}

/** Structural `AbortSignal` check, so cross-realm signals are accepted.
 * A throwing getter is treated as a malformed signal and normalized to
 * `TypeError`.
 */
function assertSignal(signal: AbortSignal | undefined): void {
  if (signal === undefined) {
    return;
  }
  const candidate = signal as unknown as {
    aborted?: unknown
    addEventListener?: unknown
    removeEventListener?: unknown
  } | null;
  let aborted: unknown;
  let addEventListener: unknown;
  let removeEventListener: unknown;
  try {
    if (typeof signal === "object" && candidate !== null) {
      aborted = candidate.aborted;
      addEventListener = candidate.addEventListener;
      removeEventListener = candidate.removeEventListener;
    }
  }
  catch {
    throw new TypeError("signal must be an AbortSignal");
  }
  if (
    typeof aborted !== "boolean"
    || typeof addEventListener !== "function"
    || typeof removeEventListener !== "function"
  ) {
    throw new TypeError("signal must be an AbortSignal");
  }
}

/** Validates the shared terminal arguments and snapshots the option values
 * (each property is read exactly once). Runs before the signal is checked
 * for abortion and before any reader is acquired, so a validation failure
 * leaves the source neither locked nor cancelled.
 */
function validateTerminalArgs(
  source: unknown,
  callback: unknown,
  options: TerminalOptions | ToArrayOptions | undefined,
): TerminalSnapshot {
  assertSource(source);
  if (callback !== NO_CALLBACK && typeof callback !== "function") {
    throw new TypeError("callback must be a function");
  }
  let signal: AbortSignal | undefined;
  let onCancelError: ((error: unknown) => void) | undefined;
  let maxItems: number | undefined;
  if (options !== undefined) {
    assertOptionsObject(options);
    signal = options.signal;
    onCancelError = options.onCancelError;
    if (callback === NO_CALLBACK) {
      maxItems = (options as ToArrayOptions).maxItems;
    }
    assertSignal(signal);
    if (onCancelError !== undefined && typeof onCancelError !== "function") {
      throw new TypeError("onCancelError must be a function");
    }
  }
  if (maxItems !== undefined) {
    assertPositiveSafeInteger("maxItems", maxItems);
  }
  return { signal, onCancelError, maxItems };
}

/** Shared consumption core for the terminal functions. Owns reader
 * acquisition, abort monitoring, and the termination procedure; each
 * function only supplies its per-chunk handling and completion value.
 *
 * Termination contract: the first terminal event to be determined wins
 * (normal completion, source error, callback failure, early termination,
 * or abort). Cancellation of the source is started but never awaited, so a
 * source that does not settle its cancellation cannot hang an already
 * determined result; cancellation failures go to `onCancelError` and never
 * replace the result. The reader lock is always released eventually: when
 * abort interrupts a pending read, release happens after that read settles,
 * so the lock may briefly outlive the rejection.
 */
async function consume<Chunk, Result>(
  source: ReadableStream<Chunk>,
  callback: unknown,
  options: TerminalOptions | ToArrayOptions | undefined,
  makeHandler: (snapshot: TerminalSnapshot) => TerminalHandler<Chunk, Result>,
): Promise<Result> {
  const snapshot = validateTerminalArgs(source, callback, options);
  const { signal, onCancelError } = snapshot;
  const handler = makeHandler(snapshot);
  // A locked source was rejected above; a `getReader()` failure here (for
  // example a race with another consumer) rejects without cancelling,
  // because the lock belongs to someone else.
  const reader = source.getReader();

  const releaseLock = (): void => {
    try {
      reader.releaseLock();
    }
    catch {
      // A throwing releaseLock (only possible for a non-standard reader)
      // must not mask the determined result or surface as an unhandled
      // rejection from a detached continuation.
    }
  };
  // Cancellation is started at most once per call (every termination path
  // sets `finished` or `aborted` before cancelling, and the abort listener
  // ignores repeat invocations), so this notifies at most once.
  const notifyCancelError = (error: unknown): void => {
    if (onCancelError === undefined) {
      return;
    }
    try {
      // The callback is invoked synchronously; a rejected promise it
      // returns is swallowed so it cannot surface as an unhandled rejection.
      void Promise.resolve(onCancelError(error)).then(undefined, () => undefined);
    }
    catch {
      // A throwing onCancelError must not affect the determined result.
    }
  };
  const startCancel = (reason: unknown): void => {
    try {
      void Promise.resolve(reader.cancel(reason)).then(undefined, notifyCancelError);
    }
    catch (error) {
      notifyCancelError(error);
    }
  };

  try {
    if (signal?.aborted === true) {
      // Read nothing, but the source was handed over, so cancellation is
      // still started. There is no pending read, so the lock can go now.
      const reason: unknown = signal.reason;
      startCancel(reason);
      releaseLock();
      throw reason;
    }
  }
  catch (error) {
    // A throwing `aborted`/`reason` getter must not leak the lock. The
    // already-aborted path above released it before throwing its reason,
    // and releasing twice is harmless for a standard reader.
    releaseLock();
    throw error;
  }

  let finished = false;
  let aborted = false;
  let abortReason: unknown;
  let rejectAbort: (reason: unknown) => void = () => undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  // The abort may fire while no race is subscribed (for example a callback
  // that aborts and then throws synchronously); this handler keeps that
  // rejection from becoming unhandled. Races still observe it.
  void abortPromise.catch(() => undefined);
  const onAbort = (): void => {
    if (finished || aborted) {
      return;
    }
    aborted = true;
    abortReason = signal?.reason;
    // Reject before cancelling: cancelling synchronously settles a pending
    // read as done, and that resolution must not win the race against the
    // abort rejection. Cancellation still starts synchronously here;
    // during a callback it cleans up in parallel with the rejection.
    rejectAbort(abortReason);
    startCancel(abortReason);
  };
  try {
    signal?.addEventListener("abort", onAbort, { once: true });
  }
  catch (error) {
    // A non-standard signal whose addEventListener throws must not leak
    // the lock acquired above.
    releaseLock();
    throw error;
  }

  try {
    let index = 0;
    for (;;) {
      let readPromise: Promise<ReadableStreamReadResult<Chunk>>;
      try {
        readPromise = reader.read();
      }
      catch (error) {
        finished = true;
        releaseLock();
        throw aborted ? abortReason : error;
      }
      let result: ReadableStreamReadResult<Chunk>;
      try {
        result = await Promise.race([readPromise, abortPromise]);
      }
      catch (error) {
        finished = true;
        if (aborted) {
          // Do not release the lock while the read is pending; the
          // cancellation started by the abort listener settles it, and
          // the lock is released then. The rejection does not wait.
          void readPromise.then(
            () => releaseLock(),
            () => releaseLock(),
          );
          throw abortReason;
        }
        // Source error: the stream is already errored, so no cancellation.
        // Note the same-turn race: if the read rejected and abort fired
        // before this continuation ran, `aborted` is already set and the
        // abort reason wins above, because a settled promise cannot be
        // distinguished synchronously from a pending one in the listener.
        releaseLock();
        throw error;
      }
      if (aborted) {
        // The read was already fulfilled when abort fired synchronously,
        // so it won the race; the abort still wins overall. No chunk is
        // processed and no further read is issued. The read has settled,
        // so the lock can go now (cancellation already started).
        finished = true;
        releaseLock();
        throw abortReason;
      }
      if (result.done) {
        finished = true;
        releaseLock();
        return handler.onDone();
      }
      let outcome: Outcome<Result>;
      try {
        outcome = await Promise.race([handler.onChunk(result.value, index), abortPromise]);
      }
      catch (error) {
        finished = true;
        if (aborted) {
          // The callback cannot be interrupted; its late settlement is
          // discarded (the race keeps its rejection handled) and no
          // further chunk is read. No read is pending, so release now.
          releaseLock();
          throw abortReason;
        }
        startCancel(error);
        releaseLock();
        throw error;
      }
      if (aborted) {
        // The callback outcome was already fulfilled when abort fired
        // synchronously, so it won the race; the abort still wins overall
        // and the outcome (including early termination) is discarded
        // without a second cancellation.
        finished = true;
        releaseLock();
        throw abortReason;
      }
      index++;
      if (outcome.done) {
        finished = true;
        // Normal early termination is not an error: cancel with no reason
        // and resolve without awaiting cancellation completion.
        startCancel(undefined);
        releaseLock();
        return outcome.value;
      }
    }
  }
  finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Consumes `source` to completion and resolves with every chunk in a newly
 * created mutable array. An empty stream resolves with `[]`.
 *
 * Every chunk is retained, so this is a memory risk on large or unbounded
 * streams; set `options.maxItems` to cap collection (see
 * {@link ToArrayOptions.maxItems}). The source is locked for the duration
 * and must not already be locked. Invalid arguments reject with a
 * `TypeError` (or `RangeError` for an out-of-range `maxItems`) without locking
 * or cancelling the source.
 */
export async function toArray<Chunk>(
  source: ReadableStream<Chunk>,
  options?: ToArrayOptions,
): Promise<Chunk[]> {
  const items: Chunk[] = [];
  return await consume(source, NO_CALLBACK, options, ({ maxItems }) => ({
    onChunk(chunk) {
      if (maxItems !== undefined && items.length >= maxItems) {
        throw new RangeError(`toArray collected chunks exceeded maxItems (${maxItems})`);
      }
      items.push(chunk);
      return CONTINUE;
    },
    onDone() {
      return items;
    },
  }));
}

/** Consumes `source` to completion, invoking `callback` with each chunk and
 * its zero-based index in the input stream. Callbacks run sequentially: the
 * next chunk is not read until the previous callback settles. The callback
 * may be synchronous or asynchronous. An empty stream resolves with
 * `undefined` without invoking the callback. If the callback throws or
 * rejects, the source is cancelled with that reason and the returned
 * promise rejects with it. The source is locked for the duration and must
 * not already be locked.
 */
export async function forEach<Chunk>(
  source: ReadableStream<Chunk>,
  callback: (chunk: Chunk, index: number) => void | PromiseLike<void>,
  options?: TerminalOptions,
): Promise<void> {
  return await consume(source, callback, options, () => ({
    async onChunk(chunk, index) {
      await callback(chunk, index);
      return CONTINUE;
    },
    onDone() {
      return undefined;
    },
  }));
}

/** Consumes `source` to completion, folding each chunk into an accumulator
 * with `reducer(accumulator, chunk, index)`, where `index` is the chunk's
 * zero-based position in the input stream. The reducer may be synchronous
 * or asynchronous and runs sequentially. `initialValue` is required; an
 * empty stream resolves with it unchanged. If the reducer throws or
 * rejects, the source is cancelled with that reason and the returned
 * promise rejects with it. The source is locked for the duration and must
 * not already be locked.
 *
 * When `initialValue` does not determine the accumulator type on its own
 * (for example `[]`, which would infer `never[]`), annotate it or give both
 * type arguments explicitly, as TypeScript has no partial type argument
 * inference:
 *
 * ```ts
 * const groups = await reduce<number, number[][]>(source, (acc, chunk) => {
 *   acc.push([chunk]);
 *   return acc;
 * }, []);
 * ```
 */
export async function reduce<Chunk, Acc>(
  source: ReadableStream<Chunk>,
  reducer: (acc: Acc, chunk: Chunk, index: number) => Acc | PromiseLike<Acc>,
  initialValue: Acc,
  options?: TerminalOptions,
): Promise<Acc> {
  let accumulator = initialValue;
  return await consume(source, reducer, options, () => ({
    async onChunk(chunk, index) {
      accumulator = await reducer(accumulator, chunk, index);
      return CONTINUE;
    },
    onDone() {
      return accumulator;
    },
  }));
}

/** Consumes `source` until `predicate` returns (or resolves to) a truthy
 * value for a chunk, then resolves with `true` and cancels the source with
 * no reason, without awaiting cancellation completion. Resolves with
 * `false` when the stream ends without a match, including for an empty
 * stream. The predicate receives the chunk and its zero-based index, may be
 * synchronous or asynchronous, and runs sequentially. If it throws or
 * rejects, the source is cancelled with that reason and the returned
 * promise rejects with it. The source is locked for the duration and must
 * not already be locked.
 */
export async function some<Chunk>(
  source: ReadableStream<Chunk>,
  predicate: (chunk: Chunk, index: number) => boolean | PromiseLike<boolean>,
  options?: TerminalOptions,
): Promise<boolean> {
  return await consume(source, predicate, options, () => ({
    async onChunk(chunk, index) {
      return await predicate(chunk, index) ? { done: true, value: true } : CONTINUE;
    },
    onDone() {
      return false;
    },
  }));
}

/** Consumes `source` until `predicate` returns (or resolves to) a falsy
 * value for a chunk, then resolves with `false` and cancels the source with
 * no reason, without awaiting cancellation completion. Resolves with `true`
 * when every chunk matches, including for an empty stream. The predicate
 * receives the chunk and its zero-based index, may be synchronous or
 * asynchronous, and runs sequentially. If it throws or rejects, the source
 * is cancelled with that reason and the returned promise rejects with it.
 * The source is locked for the duration and must not already be locked.
 */
export async function every<Chunk>(
  source: ReadableStream<Chunk>,
  predicate: (chunk: Chunk, index: number) => boolean | PromiseLike<boolean>,
  options?: TerminalOptions,
): Promise<boolean> {
  return await consume(source, predicate, options, () => ({
    async onChunk(chunk, index) {
      return await predicate(chunk, index) ? CONTINUE : { done: true, value: false };
    },
    onDone() {
      return true;
    },
  }));
}

/** Consumes `source` until `predicate` returns `true` for a chunk, then
 * resolves with that chunk and cancels the source with no reason, without
 * awaiting cancellation completion. Resolves with `undefined` when the
 * stream ends without a match, including for an empty stream.
 *
 * This overload takes a synchronous type-guard predicate and narrows the
 * resolved chunk type. Asynchronous predicates cannot narrow (TypeScript
 * has no asynchronous type predicates); use the other overload for those.
 * If the predicate throws, the source is cancelled with that reason and
 * the returned promise rejects with it.
 *
 * Note that when the input can contain `undefined`, "not found" and "found
 * `undefined`" resolve with the same value. Use {@link some} to capture the
 * match, or wrap chunks, when the distinction matters.
 *
 * The source is locked for the duration and must not already be locked.
 */
export function find<Chunk, Narrowed extends Chunk>(
  source: ReadableStream<Chunk>,
  predicate: (chunk: Chunk, index: number) => chunk is Narrowed,
  options?: TerminalOptions,
): Promise<Narrowed | undefined>;
/** Consumes `source` until `predicate` returns (or resolves to) a truthy
 * value for a chunk, then resolves with that chunk and cancels the source
 * with no reason, without awaiting cancellation completion. Resolves with
 * `undefined` when the stream ends without a match, including for an empty
 * stream. The predicate receives the chunk and its zero-based index, may be
 * synchronous or asynchronous, and runs sequentially. If it throws or
 * rejects, the source is cancelled with that reason and the returned
 * promise rejects with it.
 *
 * Note that when the input can contain `undefined`, "not found" and "found
 * `undefined`" resolve with the same value. Use {@link some} to capture the
 * match, or wrap chunks, when the distinction matters.
 *
 * The source is locked for the duration and must not already be locked.
 */
export function find<Chunk>(
  source: ReadableStream<Chunk>,
  predicate: (chunk: Chunk, index: number) => boolean | PromiseLike<boolean>,
  options?: TerminalOptions,
): Promise<Chunk | undefined>;
export async function find<Chunk>(
  source: ReadableStream<Chunk>,
  predicate: (chunk: Chunk, index: number) => boolean | PromiseLike<boolean>,
  options?: TerminalOptions,
): Promise<Chunk | undefined> {
  return await consume(source, predicate, options, () => ({
    async onChunk(chunk, index) {
      return await predicate(chunk, index) ? { done: true, value: chunk } : CONTINUE;
    },
    onDone() {
      return undefined;
    },
  }));
}
