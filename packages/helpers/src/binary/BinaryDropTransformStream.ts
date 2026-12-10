import type { TransformStreamOptions } from "../types.js";
import { toUint8Array } from "./utils.js";

export type { TransformStreamOptions } from "../types.js";

/** Drops a specified number of leading bytes, then forwards the remaining bytes. */
export class BinaryDropTransformStream<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStream<Input, Uint8Array> {
  /** Creates a transform that skips the first `byteLength` bytes.
   * @param byteLength Number of leading bytes to skip. Must be a non-negative safe integer.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(byteLength: number, options: TransformStreamOptions<Input, Uint8Array> = {}) {
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
      throw new RangeError("byteLength must be a non-negative safe integer");
    }

    let remaining = byteLength;
    super({
      transform(chunk, controller) {
        const bytes = toUint8Array(chunk);
        if (remaining === 0) {
          if (bytes.byteLength > 0) {
            controller.enqueue(bytes);
          }
          return;
        }
        if (bytes.byteLength <= remaining) {
          remaining -= bytes.byteLength;
        }
        else {
          controller.enqueue(bytes.subarray(remaining));
          remaining = 0;
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link BinaryDropTransformStream}. */
export function drop<Input extends AllowSharedBufferSource = Uint8Array>(
  byteLength: number,
  options?: TransformStreamOptions<Input, Uint8Array>,
): BinaryDropTransformStream<Input> {
  return new BinaryDropTransformStream(byteLength, options);
}
