import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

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

/** Shorthand factory for {@link DropTransformStream}. */
export function drop<Chunk>(
  count: number,
  options?: TransformStreamOptions<Chunk, Chunk>,
): DropTransformStream<Chunk> {
  return new DropTransformStream(count, options);
}
