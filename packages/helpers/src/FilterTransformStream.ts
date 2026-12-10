import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Forwards only input chunks that match a predicate. */
export class FilterTransformStream<Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a filtering transform.
   * @param predicate Synchronous or asynchronous function that returns whether a chunk should pass through.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    predicate: (chunk: Chunk) => boolean | PromiseLike<boolean>,
    options: TransformStreamOptions<Chunk, Chunk> = {},
  ) {
    super({
      async transform(chunk, controller) {
        if (await predicate(chunk)) {
          controller.enqueue(chunk);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link FilterTransformStream}. */
export function filter<Chunk>(
  predicate: (chunk: Chunk) => boolean | PromiseLike<boolean>,
  options?: TransformStreamOptions<Chunk, Chunk>,
): FilterTransformStream<Chunk> {
  return new FilterTransformStream(predicate, options);
}
