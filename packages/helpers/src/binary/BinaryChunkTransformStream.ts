import type { TransformStreamOptions } from "../types.js";
import { toUint8Array } from "./utils.js";

export type { TransformStreamOptions } from "../types.js";

/** Options for `BinaryChunkTransformStream`. */
export interface BinaryChunkTransformStreamOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStreamOptions<Input, Uint8Array> {
  /** Whether to emit a final partial chunk shorter than `byteLength` on flush. Defaults to `true`. */
  flushRemainder?: boolean
}

/** Re-chunks a binary stream into fixed-length `Uint8Array` chunks of `byteLength` bytes. */
export class BinaryChunkTransformStream<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStream<Input, Uint8Array> {
  /** Creates a binary re-chunking transform.
   * @param byteLength Exact byte length of each full output chunk. Must be a positive safe integer.
   * @param options Queuing strategies and whether to emit a final partial chunk.
   */
  constructor(byteLength: number, options: BinaryChunkTransformStreamOptions<Input> = {}) {
    if (!Number.isSafeInteger(byteLength) || byteLength <= 0) {
      throw new RangeError("byteLength must be a positive safe integer");
    }

    const flushRemainder = options.flushRemainder ?? true;
    let buffer = new Uint8Array(byteLength);
    let offset = 0;

    super({
      transform(chunk, controller) {
        const bytes = toUint8Array(chunk);
        let pos = 0;

        if (offset > 0) {
          const take = Math.min(byteLength - offset, bytes.byteLength);
          buffer.set(bytes.subarray(0, take), offset);
          offset += take;
          pos += take;
          if (offset === byteLength) {
            controller.enqueue(buffer);
            buffer = new Uint8Array(byteLength);
            offset = 0;
          }
        }

        while (pos + byteLength <= bytes.byteLength) {
          controller.enqueue(bytes.slice(pos, pos + byteLength));
          pos += byteLength;
        }

        if (pos < bytes.byteLength) {
          const rest = bytes.subarray(pos);
          buffer.set(rest, 0);
          offset = rest.byteLength;
        }
      },
      flush(controller) {
        if (flushRemainder && offset > 0) {
          controller.enqueue(buffer.slice(0, offset));
          offset = 0;
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link BinaryChunkTransformStream}. */
export function chunk<Input extends AllowSharedBufferSource = Uint8Array>(
  byteLength: number,
  options?: BinaryChunkTransformStreamOptions<Input>,
): BinaryChunkTransformStream<Input> {
  return new BinaryChunkTransformStream(byteLength, options);
}
