import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Drops input chunks while a predicate holds, then forwards the first non-matching chunk and all subsequent chunks. */
export class DropWhileTransformStream<Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a transform that skips leading chunks while `predicate` returns `true`.
   * @param predicate Synchronous or asynchronous predicate tested until it returns `false`.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    predicate: (chunk: Chunk) => boolean | PromiseLike<boolean>,
    options: TransformStreamOptions<Chunk, Chunk> = {},
  ) {
    let dropping = true;
    super({
      async transform(chunk, controller) {
        if (dropping) {
          if (await predicate(chunk)) {
            return;
          }
          dropping = false;
        }
        controller.enqueue(chunk);
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link DropWhileTransformStream}. */
export function dropWhile<Chunk>(
  predicate: (chunk: Chunk) => boolean | PromiseLike<boolean>,
  options?: TransformStreamOptions<Chunk, Chunk>,
): DropWhileTransformStream<Chunk> {
  return new DropWhileTransformStream(predicate, options);
}
