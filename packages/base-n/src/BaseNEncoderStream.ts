import type { BaseNEncoderCodec, BaseNEncoderStreamOptions } from "./types.js";
import { toUint8Array } from "./utils.js";

interface LineWrapper {
  wrap(text: string): string
  reset(): void
}

function createLineWrapper(lineLength: number | undefined, lineSeparator: string): LineWrapper | undefined {
  if (lineLength === undefined) {
    return undefined;
  }
  if (!Number.isSafeInteger(lineLength) || lineLength <= 0) {
    throw new RangeError("lineLength must be a positive safe integer");
  }
  let column = 0;
  return {
    wrap(text: string): string {
      if (text.length === 0) {
        return "";
      }
      let result = "";
      let offset = 0;
      while (offset < text.length) {
        if (column === lineLength) {
          result += lineSeparator;
          column = 0;
        }
        const remainingInLine = lineLength - column;
        const take = Math.min(remainingInLine, text.length - offset);
        result += text.slice(offset, offset + take);
        offset += take;
        column += take;
      }
      return result;
    },
    reset(): void {
      column = 0;
    },
  };
}

/**
 * `TransformStream` that encodes binary chunks (`AllowSharedBufferSource`) into Base-N text (`string`)
 * using a pluggable `BaseNEncoderCodec`.
 */
export class BaseNEncoderStream<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStream<Input, string> {
  /**
   * Creates a new Base-N encoder transform stream.
   * @param codec Codec providing the incremental encoder implementation (e.g. `base64()`, `base32()`, `base58()`, `hex()`, `base85()`).
   * @param options Optional stream mode, line wrapping, and queuing strategies.
   */
  constructor(codec: BaseNEncoderCodec, options: BaseNEncoderStreamOptions<Input> = {}) {
    const mode = options.mode ?? "stream";
    if (mode !== "stream" && mode !== "record") {
      throw new RangeError(`Invalid mode "${String(mode)}"; expected "stream" or "record"`);
    }
    const lineSeparator = options.lineSeparator ?? "\n";
    const wrapper = createLineWrapper(options.lineLength, lineSeparator);

    if (mode === "record") {
      super({
        async transform(chunk, controller) {
          const bytes = toUint8Array(chunk);
          const encoder = codec.createEncoder();
          const part1 = await encoder.encode(bytes);
          const part2 = await encoder.flush();
          const combined = part1 + part2;
          if (wrapper !== undefined) {
            wrapper.reset();
            controller.enqueue(wrapper.wrap(combined));
          }
          else {
            controller.enqueue(combined);
          }
        },
      }, options.writableStrategy, options.readableStrategy);
    }
    else {
      const encoder = codec.createEncoder();
      super({
        async transform(chunk, controller) {
          const bytes = toUint8Array(chunk);
          const encoded = await encoder.encode(bytes);
          if (encoded.length > 0) {
            controller.enqueue(wrapper !== undefined ? wrapper.wrap(encoded) : encoded);
          }
        },
        async flush(controller) {
          const tail = await encoder.flush();
          if (tail.length > 0) {
            controller.enqueue(wrapper !== undefined ? wrapper.wrap(tail) : tail);
          }
        },
      }, options.writableStrategy, options.readableStrategy);
    }
  }
}

/** Shorthand factory for {@link BaseNEncoderStream}. */
export function encode<Input extends AllowSharedBufferSource = Uint8Array>(
  codec: BaseNEncoderCodec,
  options?: BaseNEncoderStreamOptions<Input>,
): BaseNEncoderStream<Input> {
  return new BaseNEncoderStream(codec, options);
}
