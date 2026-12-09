import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import type {
  BaseNCodec,
  BaseNDecoderState,
  BaseNDecoderStreamOptions,
  BaseNEncoderState,
  BaseNEncoderStreamOptions,
} from "../types.js";
import { EMPTY_BYTES, getCodeAt, getInputLength, isAsciiWhitespace } from "../utils.js";

/** Letter case used when encoding hexadecimal output. */
export type HexCase = "lower" | "upper";

/** Options for the `hex()` / `base16()` codec. */
export interface HexCodecOptions {
  /** Letter case for encoded output. Defaults to `"lower"`. */
  case?: HexCase
  /** Whether to ignore ASCII whitespace during decoding. Defaults to `false`. */
  ignoreWhitespace?: boolean
}

/** Combined codec and encoder stream options for the Hex `encode()` shorthand. */
export interface HexEncodeOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends HexCodecOptions, BaseNEncoderStreamOptions<Input> {}

/** Combined codec and decoder stream options for the Hex `decode()` shorthand. */
export interface HexDecodeOptions<Input extends string | AllowSharedBufferSource = string>
  extends HexCodecOptions, BaseNDecoderStreamOptions<Input> {}

const LOWER_TABLE: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
const UPPER_TABLE: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase());

function decodeHexChar(code: number): number {
  if (code >= 0x30 && code <= 0x39) {
    return code - 0x30;
  }
  if (code >= 0x41 && code <= 0x46) {
    return code - 0x41 + 10;
  }
  if (code >= 0x61 && code <= 0x66) {
    return code - 0x61 + 10;
  }
  return -1;
}

/**
 * Creates a streaming Base16 (Hexadecimal, RFC 4648) codec with O(1) memory overhead.
 * @param options Optional letter case and whitespace handling settings.
 */
export function hex(options: HexCodecOptions = {}): BaseNCodec {
  const letterCase = options.case ?? "lower";
  if (letterCase !== "lower" && letterCase !== "upper") {
    throw new RangeError(`Invalid hex case "${String(letterCase)}"; expected "lower" or "upper"`);
  }
  const ignoreWhitespace = options.ignoreWhitespace ?? false;
  const table = letterCase === "upper" ? UPPER_TABLE : LOWER_TABLE;

  return {
    name: "hex",
    createEncoder(): BaseNEncoderState {
      return {
        encode(chunk: Uint8Array): string {
          if (chunk.byteLength === 0) {
            return "";
          }
          let out = "";
          for (let i = 0; i < chunk.byteLength; i += 1) {
            out += table[chunk[i]!]!;
          }
          return out;
        },
        flush(): string {
          return "";
        },
      };
    },
    createDecoder(): BaseNDecoderState {
      let pendingNibble = -1;
      return {
        decode(chunk: string | Uint8Array): Uint8Array {
          const len = getInputLength(chunk);
          if (len === 0) {
            return EMPTY_BYTES;
          }
          const maxBytes = Math.floor((len + (pendingNibble === -1 ? 0 : 1)) / 2);
          const out = new Uint8Array(maxBytes);
          let outIndex = 0;

          for (let i = 0; i < len; i += 1) {
            const code = getCodeAt(chunk, i);
            if (ignoreWhitespace && isAsciiWhitespace(code)) {
              continue;
            }
            const nibble = decodeHexChar(code);
            if (nibble === -1) {
              throw new SyntaxError(`Invalid hex character "${String.fromCharCode(code)}"`);
            }
            if (pendingNibble === -1) {
              pendingNibble = nibble;
            }
            else {
              out[outIndex] = (pendingNibble << 4) | nibble;
              outIndex += 1;
              pendingNibble = -1;
            }
          }

          return outIndex === 0 ? EMPTY_BYTES : (outIndex === out.byteLength ? out : out.subarray(0, outIndex));
        },
        flush(): Uint8Array {
          if (pendingNibble !== -1) {
            pendingNibble = -1;
            throw new SyntaxError("Unexpected trailing odd hex digit at end of stream");
          }
          return EMPTY_BYTES;
        },
      };
    },
  };
}

/** Alias for `hex()` (RFC 4648 Base16). */
export const base16 = hex;

/** Shorthand for `new BaseNEncoderStream(hex(options), options)`. */
export function encode<Input extends AllowSharedBufferSource = Uint8Array>(
  options: HexEncodeOptions<Input> = {},
): BaseNEncoderStream<Input> {
  return new BaseNEncoderStream(hex(options), options);
}

/** Shorthand for `new BaseNDecoderStream(hex(options), options)`. */
export function decode<Input extends string | AllowSharedBufferSource = string>(
  options: HexDecodeOptions<Input> = {},
): BaseNDecoderStream<Input> {
  return new BaseNDecoderStream(hex(options), options);
}
