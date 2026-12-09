import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Options for a chunking transform. */
export interface ChunkTransformStreamOptions<Input> extends TransformStreamOptions<Input, Input[]> {
  /** Whether to emit a final chunk when it contains fewer than `size` items. Defaults to `true`. */
  flushRemainder?: boolean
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

/** Shorthand factory for {@link ChunkTransformStream}. */
export function chunk<Chunk>(
  size: number,
  options?: ChunkTransformStreamOptions<Chunk>,
): ChunkTransformStream<Chunk> {
  return new ChunkTransformStream(size, options);
}
