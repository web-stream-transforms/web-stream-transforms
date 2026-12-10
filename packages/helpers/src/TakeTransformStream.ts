import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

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

/** Shorthand factory for {@link TakeTransformStream}. */
export function take<Chunk>(
  count: number,
  options?: TransformStreamOptions<Chunk, Chunk>,
): TakeTransformStream<Chunk> {
  return new TakeTransformStream(count, options);
}
