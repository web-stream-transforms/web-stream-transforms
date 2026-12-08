/** Queuing strategies for a transform stream's writable and readable sides. */
export interface TransformStreamOptions<Input, Output> {
  /** Queuing strategy for the writable side. */
  writableStrategy?: QueuingStrategy<Input>
  /** Queuing strategy for the readable side. */
  readableStrategy?: QueuingStrategy<Output>
}

/** Options for a chunking transform. */
export interface ChunkTransformStreamOptions<Input> extends TransformStreamOptions<Input, Input[]> {
  /** Whether to emit a final chunk when it contains fewer than `size` items. Defaults to `true`. */
  flushRemainder?: boolean
}

/** Transforms each input chunk into one output chunk. */
export class MapTransformStream<Input, Output> extends TransformStream<Input, Output> {
  /** Creates a mapping transform.
   * @param mapper Function that maps each input chunk.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    mapper: (chunk: Input) => Output,
    options: TransformStreamOptions<Input, Output> = {},
  ) {
    super({
      transform(chunk, controller) {
        controller.enqueue(mapper(chunk));
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Forwards only input chunks that match a predicate. */
export class FilterTransformStream<Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a filtering transform.
   * @param predicate Function that returns whether a chunk should pass through.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    predicate: (chunk: Chunk) => boolean,
    options: TransformStreamOptions<Chunk, Chunk> = {},
  ) {
    super({
      transform(chunk, controller) {
        if (predicate(chunk)) {
          controller.enqueue(chunk);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Forwards at most a specified number of input chunks and then closes. */
export class TakeTransformStream<Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a transform that forwards at most `count` chunks.
   * @param count Maximum number of chunks to forward. Must be a non-negative safe integer.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(count: number, options: TransformStreamOptions<Chunk, Chunk> = {}) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError("count must be a non-negative safe integer");
    }

    let remaining = count;
    super({
      start(controller) {
        if (remaining === 0) {
          controller.terminate();
        }
      },
      transform(chunk, controller) {
        controller.enqueue(chunk);
        remaining -= 1;
        if (remaining === 0) {
          controller.terminate();
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Drops a specified number of input chunks, then forwards the rest. */
export class DropTransformStream<Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a transform that skips the first `count` chunks.
   * @param count Number of chunks to skip. Must be a non-negative safe integer.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(count: number, options: TransformStreamOptions<Chunk, Chunk> = {}) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError("count must be a non-negative safe integer");
    }

    let remaining = count;
    super({
      transform(chunk, controller) {
        if (remaining > 0) {
          remaining -= 1;
        }
        else {
          controller.enqueue(chunk);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Expands each input chunk into chunks from a synchronous or asynchronous iterable. */
export class FlatMapTransformStream<Input, Output> extends TransformStream<Input, Output> {
  /** Creates an asynchronous flat-mapping transform.
   * @param mapper Function that creates output chunks for each input chunk.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    mapper: (chunk: Input) => Iterable<Output> | AsyncIterable<Output> | Promise<Iterable<Output> | AsyncIterable<Output>>,
    options: TransformStreamOptions<Input, Output> = {},
  ) {
    super({
      async transform(chunk, controller) {
        const values = await mapper(chunk);
        for await (const value of values) {
          controller.enqueue(value);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Groups input chunks into arrays of a fixed size. */
export class ChunkTransformStream<Chunk> extends TransformStream<Chunk, Chunk[]> {
  /** Creates a transform that emits arrays containing up to `size` input chunks.
   * @param size Number of items in each full output chunk. Must be a positive safe integer.
   * @param options Queuing strategies and whether to emit a final partial chunk.
   */
  constructor(size: number, options: ChunkTransformStreamOptions<Chunk> = {}) {
    if (!Number.isSafeInteger(size) || size <= 0) {
      throw new RangeError("size must be a positive safe integer");
    }

    const flushRemainder = options.flushRemainder ?? true;
    let chunk: Chunk[] = [];
    super({
      transform(value, controller) {
        chunk.push(value);
        if (chunk.length === size) {
          controller.enqueue(chunk);
          chunk = [];
        }
      },
      flush(controller) {
        if (flushRemainder && chunk.length > 0) {
          controller.enqueue(chunk);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}
