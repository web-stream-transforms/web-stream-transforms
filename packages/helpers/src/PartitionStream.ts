/** Predicate used by {@link PartitionStream} to route each chunk to exactly one output.
 * Receives the chunk and its zero-based index in the input stream, and returns
 * (or resolves to) `true` for the matched output and `false` for the unmatched output.
 * Each chunk is evaluated exactly once.
 */
export type PartitionPredicate<Chunk>
  = (chunk: Chunk, index: number) => boolean | PromiseLike<boolean>;

/** Options for a partition stream. */
export interface PartitionStreamOptions<
  Chunk,
  Matched extends Chunk = Chunk,
  Unmatched extends Chunk = [Chunk] extends [Matched] ? Chunk : Exclude<Chunk, Matched>,
> {
  /** Maximum number of chunks held in the partition's own per-output buffer
   * while that output is not being pulled. Only chunks waiting in that buffer
   * count against this limit: a chunk delivered against an outstanding pull,
   * and chunks already handed over to the output's own internal queue, do not
   * count. With the default queuing strategies an output can therefore hold
   * up to `maxBufferedChunks + 1` chunks in total (the extra chunk sits in
   * the output's internal queue); a custom readable strategy with a larger
   * high-water mark or smaller `size()` values can raise that extra amount.
   * When a chunk would exceed the limit, the stream errors with a `RangeError`:
   * both outputs and the writable side error with that reason.
   * Defaults to `undefined`, meaning buffered chunks are not limited (the same
   * unbounded behavior as `ReadableStream.prototype.tee()`).
   * Must be a positive safe integer when specified.
   */
  maxBufferedChunks?: number
  /** Queuing strategy for the writable side. */
  writableStrategy?: QueuingStrategy<Chunk>
  /** Queuing strategy for the matched readable side. */
  matchedStrategy?: QueuingStrategy<Matched>
  /** Queuing strategy for the unmatched readable side. */
  unmatchedStrategy?: QueuingStrategy<Unmatched>
}

type BranchState = "open" | "closed" | "errored" | "cancelled";

interface Branch<Chunk> {
  stream: ReadableStream<Chunk>
  controller: ReadableStreamDefaultController<Chunk>
  queue: Chunk[]
  demand: boolean
  closing: boolean
  state: BranchState
}

/** Splits one input stream into two output streams by a predicate.
 * This is not a `TransformStream`: it exposes one `writable` and two readable
 * sides (`matched` and `unmatched`). Each written chunk is evaluated by the
 * predicate exactly once and routed to exactly one of the outputs.
 *
 * Backpressure: a `write()` only waits while both outputs are full (each has
 * buffered chunks and is not being pulled). As long as either output is being
 * consumed, writes proceed and chunks for the slower output are buffered, so
 * consuming one output to completion before starting the other does not deadlock.
 * Note that if the predicate routes (nearly) all chunks to one side, the other
 * side's buffer stays empty, so writes may not block even when neither output
 * is being consumed; `maxBufferedChunks` is the protection in that case.
 *
 * Cancelling one output discards the chunks routed to it and lets the other
 * output run to completion; cancelling both outputs errors the writable side,
 * which cancels a source connected through `pipeTo()`. Errors from the source,
 * the writable side, or the predicate error both outputs with the same reason.
 * Aborting the writable side also errors both outputs, even while a `write()`
 * is waiting for the outputs to unblock.
 *
 * The `Matched` and `Unmatched` type arguments are meant to be inferred from
 * a type-guard predicate. Supplying them explicitly alongside a plain
 * (non-guard) predicate asserts that the predicate narrows accordingly; like
 * any TypeScript type predicate, that assertion is trusted and is not checked
 * at runtime, so prefer letting the types be inferred.
 *
 * TypeScript does not infer the remaining type arguments when only some of
 * them are given explicitly, so `new PartitionStream<Chunk>(guard)` does not
 * infer `Matched`: it falls back to `Chunk`, and both outputs keep the chunk
 * type. Either omit the type arguments and annotate the predicate's parameter
 * instead, or use the {@link partition} function, which infers all of them.
 */
export class PartitionStream<
  Chunk,
  Matched extends Chunk = Chunk,
  Unmatched extends Chunk = [Chunk] extends [Matched] ? Chunk : Exclude<Chunk, Matched>,
> {
  /** Writable side receiving the input chunks. */
  readonly writable: WritableStream<Chunk>;
  /** Readable side emitting the chunks for which the predicate returned `true`. */
  readonly matched: ReadableStream<Matched>;
  /** Readable side emitting the chunks for which the predicate returned `false`. */
  readonly unmatched: ReadableStream<Unmatched>;

  /** Creates a partition stream.
   * @param predicate Synchronous type-guard predicate narrowing the matched chunk type.
   * @param options Optional buffering limit and queuing strategies.
   */
  constructor(
    predicate: (chunk: Chunk, index: number) => chunk is Matched,
    options?: PartitionStreamOptions<Chunk, Matched, Unmatched>,
  );
  /** Creates a partition stream.
   * @param predicate Synchronous or asynchronous predicate returning whether a chunk
   * goes to the matched output.
   * @param options Optional buffering limit and queuing strategies.
   */
  constructor(
    predicate: PartitionPredicate<Chunk>,
    options?: PartitionStreamOptions<Chunk, Matched, Unmatched>,
  );
  constructor(
    predicate: PartitionPredicate<Chunk>,
    options: PartitionStreamOptions<Chunk, Matched, Unmatched> = {},
  ) {
    const maxBufferedChunks = options.maxBufferedChunks;
    if (
      maxBufferedChunks !== undefined
      && (!Number.isSafeInteger(maxBufferedChunks) || maxBufferedChunks <= 0)
    ) {
      throw new RangeError("maxBufferedChunks must be a positive safe integer");
    }

    let streamState: "open" | "errored" | "closed" = "open";
    let streamError: unknown;
    let writableController!: WritableStreamDefaultController;
    const waiters = new Set<() => void>();

    function notifyWaiters(): void {
      const pending = [...waiters];
      waiters.clear();
      for (const resolve of pending) {
        resolve();
      }
    }

    function flushBranch(branch: Branch<Chunk>): void {
      // pull() is only invoked when the stream has demand (either desiredSize > 0
      // or a pending read with highWaterMark === 0), so always deliver at least
      // one queued chunk, then continue while desiredSize > 0.
      do {
        // Callers only invoke flushBranch when branch.queue is non-empty.
        branch.controller.enqueue(branch.queue.shift() as Chunk);
      } while (branch.queue.length > 0 && (branch.controller.desiredSize as number) > 0);
    }

    function closeBranch(branch: Branch<Chunk>): void {
      branch.state = "closed";
      branch.controller.close();
    }

    function errorAll(reason: unknown): void {
      streamState = "errored";
      streamError = reason;
      for (const branch of [matchedBranch, unmatchedBranch]) {
        if (branch.state === "open") {
          branch.state = "errored";
          branch.queue.length = 0;
          branch.demand = false;
          branch.controller.error(reason);
        }
      }
      notifyWaiters();
    }

    function isBlocked(branch: Branch<Chunk>): boolean {
      return branch.state === "open" && !branch.demand && branch.queue.length > 0;
    }

    function deliver(branch: Branch<Chunk>, chunk: Chunk): void {
      if (branch.state === "cancelled" || branch.state === "errored") {
        // The branch is gone (cancelled) or the stream errored while an
        // asynchronous predicate was still evaluating this chunk.
        return;
      }
      if (branch.demand) {
        branch.demand = false;
        branch.controller.enqueue(chunk);
        return;
      }
      branch.queue.push(chunk);
      if (maxBufferedChunks !== undefined && branch.queue.length > maxBufferedChunks) {
        const error = new RangeError(
          `PartitionStream buffered chunks exceeded maxBufferedChunks (${maxBufferedChunks})`,
        );
        errorAll(error);
        throw error;
      }
    }

    function createBranch(strategy: QueuingStrategy<Chunk> | undefined): Branch<Chunk> {
      // Filled in synchronously below, before any chunk can flow through the branch.
      const branch = {} as Branch<Chunk>;
      branch.queue = [];
      branch.demand = false;
      branch.closing = false;
      branch.state = "open";
      branch.stream = new ReadableStream<Chunk>({
        start(controller) {
          branch.controller = controller;
        },
        pull() {
          if (branch.queue.length > 0) {
            flushBranch(branch);
            if (branch.queue.length === 0 && branch.closing) {
              closeBranch(branch);
            }
          }
          else {
            branch.demand = true;
          }
          notifyWaiters();
        },
        cancel(reason) {
          branch.state = "cancelled";
          branch.queue.length = 0;
          branch.demand = false;
          if (
            matchedBranch.state === "cancelled"
            && unmatchedBranch.state === "cancelled"
          ) {
            // Erroring an already closed or errored writable is a no-op, so this
            // is also safe when the writable side finished normally beforehand.
            writableController.error(reason);
          }
          notifyWaiters();
        },
      }, strategy);
      return branch;
    }

    // Each branch only ever receives chunks of its own narrowed type, so its
    // strategy is safe to use where a `Chunk` strategy is expected.
    const matchedBranch = createBranch(options.matchedStrategy as QueuingStrategy<Chunk>);
    const unmatchedBranch = createBranch(options.unmatchedStrategy as QueuingStrategy<Chunk>);

    let nextIndex = 0;
    this.writable = new WritableStream<Chunk>({
      start(controller) {
        writableController = controller;
        // A sink's abort() is not invoked until an in-flight write() settles,
        // so a write() waiting for both outputs to unblock would never see an
        // abort and deadlock. The controller's signal, on the other hand,
        // fires during an in-flight write(): error the outputs (which also
        // wakes any waiting write) as soon as an abort is signalled.
        controller.signal.addEventListener("abort", () => {
          errorAll(controller.signal.reason);
        }, { once: true });
      },
      async write(chunk) {
        const index = nextIndex;
        nextIndex += 1;
        let match: boolean;
        try {
          match = await predicate(chunk, index);
        }
        catch (error) {
          errorAll(error);
          throw error;
        }
        deliver(match ? matchedBranch : unmatchedBranch, chunk);
        while (streamState === "open" && isBlocked(matchedBranch) && isBlocked(unmatchedBranch)) {
          await new Promise<void>((resolve) => {
            waiters.add(resolve);
          });
        }
        if (streamState === "errored") {
          // The wait above was interrupted by an abort (see start()): reject
          // so this write settles and the pending sink abort() can proceed.
          throw streamError;
        }
      },
      close() {
        streamState = "closed";
        for (const branch of [matchedBranch, unmatchedBranch]) {
          if (branch.state === "open") {
            branch.closing = true;
            if (branch.queue.length === 0) {
              closeBranch(branch);
            }
          }
        }
      },
      abort(reason) {
        errorAll(reason);
      },
    }, options.writableStrategy);
    this.matched = matchedBranch.stream as ReadableStream<Matched>;
    this.unmatched = unmatchedBranch.stream as ReadableStream<Unmatched>;
  }
}

/** Shorthand for {@link PartitionStream} with a synchronous type-guard predicate.
 * Pipes `source` into a new `PartitionStream` and returns its two readable sides:
 * chunks matching the guard are narrowed to `Matched`, and the remaining chunks
 * are narrowed to `Exclude<Chunk, Matched>`. The chunk type is inferred from
 * `source` alone (the predicate parameter is `NoInfer`), so a generic guard
 * such as `(chunk: unknown) => chunk is string` can be passed inline without
 * widening the unmatched output to `ReadableStream<unknown>`.
 */
export function partition<Chunk, Matched extends Chunk>(
  source: ReadableStream<Chunk>,
  predicate: (chunk: NoInfer<Chunk>, index: number) => chunk is Matched,
  options?: PartitionStreamOptions<Chunk, Matched>,
): readonly [ReadableStream<Matched>, ReadableStream<Exclude<Chunk, Matched>>];
/** Shorthand for {@link PartitionStream}. Pipes `source` into a new
 * `PartitionStream` and returns its two readable sides (`matched`, `unmatched`).
 * Errors from the source or the predicate error both returned streams.
 */
export function partition<Chunk>(
  source: ReadableStream<Chunk>,
  predicate: PartitionPredicate<NoInfer<Chunk>>,
  options?: PartitionStreamOptions<Chunk>,
): readonly [ReadableStream<Chunk>, ReadableStream<Chunk>];
export function partition<Chunk>(
  source: ReadableStream<Chunk>,
  predicate: PartitionPredicate<Chunk>,
  options?: PartitionStreamOptions<Chunk>,
): readonly [ReadableStream<Chunk>, ReadableStream<Chunk>] {
  const stream = new PartitionStream<Chunk, Chunk, Chunk>(predicate, options);
  // Errors are propagated to both readable sides by PartitionStream itself, so
  // the pipe promise only needs a handler to avoid an unhandled rejection.
  void source.pipeTo(stream.writable).catch(() => undefined);
  return [stream.matched, stream.unmatched];
}
