import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Forwards input chunks while a predicate holds, then terminates the stream. */
export class TakeWhileTransformStream<Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a transform that forwards chunks while `predicate` returns `true`.
   * @param predicate Synchronous or asynchronous predicate tested on each chunk.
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
        else {
          controller.terminate();
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link TakeWhileTransformStream}. */
export function takeWhile<Chunk>(
  predicate: (chunk: Chunk) => boolean | PromiseLike<boolean>,
  options?: TransformStreamOptions<Chunk, Chunk>,
): TakeWhileTransformStream<Chunk> {
  return new TakeWhileTransformStream(predicate, options);
}
