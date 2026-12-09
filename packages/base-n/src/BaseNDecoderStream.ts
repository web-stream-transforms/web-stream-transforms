import type { BaseNDecoderCodec, BaseNDecoderStreamOptions } from "./types.js";
import { concatTwoBytes, toUint8Array } from "./utils.js";

/**
 * `TransformStream` that decodes Base-N encoded text (`string`) or ASCII bytes (`AllowSharedBufferSource`)
 * into binary `Uint8Array` chunks using a pluggable `BaseNDecoderCodec`.
 */
export class BaseNDecoderStream<Input extends string | AllowSharedBufferSource = string>
  extends TransformStream<Input, Uint8Array> {
  /**
   * Creates a new Base-N decoder transform stream.
   * @param codec Codec providing the incremental decoder implementation (e.g. `base64()`, `base32()`, `base58()`, `hex()`, `base85()`).
   * @param options Optional stream mode and queuing strategies.
   */
  constructor(codec: BaseNDecoderCodec, options: BaseNDecoderStreamOptions<Input> = {}) {
    const mode = options.mode ?? "stream";
    if (mode !== "stream" && mode !== "record") {
      throw new RangeError(`Invalid mode "${String(mode)}"; expected "stream" or "record"`);
    }

    if (mode === "record") {
      super({
        async transform(chunk, controller) {
          const input = typeof chunk === "string" ? chunk : toUint8Array(chunk);
          const decoder = codec.createDecoder();
          const part1 = await decoder.decode(input);
          const part2 = await decoder.flush();
          controller.enqueue(concatTwoBytes(part1, part2));
        },
      }, options.writableStrategy, options.readableStrategy);
    }
    else {
      const decoder = codec.createDecoder();
      super({
        async transform(chunk, controller) {
          const input = typeof chunk === "string" ? chunk : toUint8Array(chunk);
          const decoded = await decoder.decode(input);
          if (decoded.byteLength > 0) {
            controller.enqueue(decoded);
          }
        },
        async flush(controller) {
          const tail = await decoder.flush();
          if (tail.byteLength > 0) {
            controller.enqueue(tail);
          }
        },
      }, options.writableStrategy, options.readableStrategy);
    }
  }
}

/** Shorthand factory for {@link BaseNDecoderStream}. */
export function decode<Input extends string | AllowSharedBufferSource = string>(
  codec: BaseNDecoderCodec,
  options?: BaseNDecoderStreamOptions<Input>,
): BaseNDecoderStream<Input> {
  return new BaseNDecoderStream(codec, options);
}
