import type { TransformStreamOptions } from "../types.js";
import { toUint8Array } from "./utils.js";

export type { TransformStreamOptions } from "../types.js";

/** Forwards at most a specified number of bytes and then terminates the stream. */
export class BinaryTakeTransformStream<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStream<Input, Uint8Array> {
  /** Creates a transform that forwards at most `byteLength` bytes.
   * @param byteLength Maximum number of bytes to forward. Must be a non-negative safe integer.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(byteLength: number, options: TransformStreamOptions<Input, Uint8Array> = {}) {
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
      throw new RangeError("byteLength must be a non-negative safe integer");
    }

    let remaining = byteLength;
    super({
      start(controller) {
        if (remaining === 0) {
          controller.terminate();
        }
      },
      transform(chunk, controller) {
        const bytes = toUint8Array(chunk);
        if (bytes.byteLength === 0) {
          return;
        }
        if (bytes.byteLength <= remaining) {
          controller.enqueue(bytes);
          remaining -= bytes.byteLength;
          if (remaining === 0) {
            controller.terminate();
          }
        }
        else {
          controller.enqueue(bytes.subarray(0, remaining));
          remaining = 0;
          controller.terminate();
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link BinaryTakeTransformStream}. */
export function take<Input extends AllowSharedBufferSource = Uint8Array>(
  byteLength: number,
  options?: TransformStreamOptions<Input, Uint8Array>,
): BinaryTakeTransformStream<Input> {
  return new BinaryTakeTransformStream(byteLength, options);
}
