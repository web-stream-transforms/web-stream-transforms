import type { TransformStreamOptions } from "./types.js";
import { assertOptionsObject, assertPositiveSafeInteger } from "./validation.js";

export type { TransformStreamOptions } from "./types.js";

/** Options for a sliding window transform. */
export interface SlidingWindowOptions<Chunk> extends TransformStreamOptions<Chunk, Chunk[]> {
  /** Distance between the start indexes of consecutive windows. Defaults to
   * `1` (every chunk starts a new window). A `step` larger than the window
   * size skips the chunks between windows: they belong to no window and are
   * discarded. Must be a positive safe integer when specified.
   */
  step?: number
}

/** Emits arrays of the most recent `size` input chunks, like
 * `ChunkTransformStream` but with overlapping windows. Windows start at input
 * indexes `0, step, 2 * step, ...`, and a window is emitted as soon as its
 * final chunk arrives. Only full windows are emitted: a trailing partial
 * window (and any skipped region when `step` exceeds `size`) produces no
 * output, including at flush. Each emitted array is newly created, but its
 * elements are the original chunk references. At most `size` chunks are
 * retained.
 */
export class SlidingWindowTransformStream<Chunk> extends TransformStream<Chunk, Chunk[]> {
  /** Creates a sliding window transform.
   * @param size Number of items in each emitted window. Must be a positive safe integer.
   * @param options Optional step and queuing strategies.
   */
  constructor(size: number, options: SlidingWindowOptions<Chunk> = {}) {
    assertPositiveSafeInteger("size", size);
    assertOptionsObject(options);
    const step = options.step === undefined ? 1 : options.step;
    assertPositiveSafeInteger("step", step);

    let window: Chunk[] = [];
    let index = 0;
    let nextStart = 0;
    super({
      transform(chunk, controller) {
        const current = index++;
        if (current < nextStart) {
          return;
        }
        window.push(chunk);
        if (current === nextStart + size - 1) {
          controller.enqueue(window.slice());
          nextStart += step;
          window = window.slice(step);
        }
      },
      flush() {
        window = [];
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link SlidingWindowTransformStream}. */
export function slidingWindow<Chunk>(
  size: number,
  options?: SlidingWindowOptions<Chunk>,
): SlidingWindowTransformStream<Chunk> {
  return new SlidingWindowTransformStream(size, options);
}
