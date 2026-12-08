import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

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
