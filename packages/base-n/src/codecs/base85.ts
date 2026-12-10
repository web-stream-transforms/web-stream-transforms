import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import type {
  BaseNCodec,
  BaseNDecoderState,
  BaseNDecoderStreamOptions,
  BaseNEncoderState,
  BaseNEncoderStreamOptions,
} from "../types.js";
import { EMPTY_BYTES, getCodeAt, getInputLength, isAsciiWhitespace, validateAsciiAlphabet } from "../utils.js";

/** Standard Base85 alphabet presets. */
export const BASE85_ALPHABETS = {
  /** Adobe Ascii85 alphabet (`!` through `u`, ASCII 33–117). */
  ascii85: "!\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstu",
  /** ZeroMQ Z85 alphabet. */
  z85: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#",
  /** RFC 1924 Base85 alphabet (used with 4-byte block encoding, matching Python `base64.b85encode` / Git). */
  rfc1924: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~",
} as const;

/** Supported Base85 dialect variants. */
export type Base85Variant = keyof typeof BASE85_ALPHABETS;

/** Options for the `base85()` codec. */
export interface Base85CodecOptions {
  /** Base85 dialect variant. Defaults to `"ascii85"`. */
  variant?: Base85Variant
  /**
   * For `"ascii85"`, whether to wrap encoded output in `<~` / `~>` delimiters and
   * expect/strip them during decoding. Defaults to `false`.
   */
  delimiters?: boolean
  /**
   * Whether to ignore ASCII whitespace during decoding.
   * Defaults to `true` for `"ascii85"` and `false` for `"z85"` and `"rfc1924"`.
   */
  ignoreWhitespace?: boolean
}

/** Combined codec and encoder stream options for the Base85 `encode()` shorthand. */
export interface Base85EncodeOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends Base85CodecOptions, BaseNEncoderStreamOptions<Input> {}

/** Combined codec and decoder stream options for the Base85 `decode()` shorthand. */
export interface Base85DecodeOptions<Input extends string | AllowSharedBufferSource = string>
  extends Base85CodecOptions, BaseNDecoderStreamOptions<Input> {}

const POW85_4 = 85 * 85 * 85 * 85; // 52,200,625
const POW85_3 = 85 * 85 * 85; // 614,125
const POW85_2 = 85 * 85; // 7,225

function encodeQuad(value: number, alphabet: string): string {
  const c4 = value % 85;
  let q = Math.floor(value / 85);
  const c3 = q % 85;
  q = Math.floor(q / 85);
  const c2 = q % 85;
  q = Math.floor(q / 85);
  const c1 = q % 85;
  const c0 = Math.floor(q / 85);
  return alphabet.charAt(c0)
    + alphabet.charAt(c1)
    + alphabet.charAt(c2)
    + alphabet.charAt(c3)
    + alphabet.charAt(c4);
}

function decodeGroupToBytes(
  group: Uint8Array,
  count: number,
  out: Uint8Array,
  outIndex: number,
): number {
  const v0 = group[0]!;
  const v1 = group[1]!;
  const v2 = count > 2 ? group[2]! : 84;
  const v3 = count > 3 ? group[3]! : 84;
  const v4 = count > 4 ? group[4]! : 84;

  const value = v0 * POW85_4 + v1 * POW85_3 + v2 * POW85_2 + v3 * 85 + v4;
  if (value > 0xffffffff) {
    throw new SyntaxError("Base85 5-character group overflows 32-bit unsigned integer");
  }

  const byteCount = count - 1;
  out[outIndex] = (value >>> 24) & 0xff;
  if (byteCount > 1) {
    out[outIndex + 1] = (value >>> 16) & 0xff;
  }
  if (byteCount > 2) {
    out[outIndex + 2] = (value >>> 8) & 0xff;
  }
  if (byteCount > 3) {
    out[outIndex + 3] = value & 0xff;
  }
  return outIndex + byteCount;
}

/**
 * Creates a streaming Base85 (`ascii85` / `z85` / `rfc1924`) codec with O(1) memory overhead.
 * @param options Optional variant, delimiter, and whitespace settings.
 */
export function base85(options: Base85CodecOptions = {}): BaseNCodec {
  const variant = options.variant ?? "ascii85";
  if (variant !== "ascii85" && variant !== "z85" && variant !== "rfc1924") {
    throw new RangeError(`Invalid Base85 variant "${String(variant)}"; expected "ascii85", "z85", or "rfc1924"`);
  }
  const delimiters = options.delimiters ?? false;
  if (delimiters && variant !== "ascii85") {
    throw new RangeError("delimiters option is only supported for the \"ascii85\" variant");
  }
  const ignoreWhitespace = options.ignoreWhitespace ?? (variant === "ascii85");
  const alphabet = BASE85_ALPHABETS[variant];
  const lookup = validateAsciiAlphabet(alphabet, 85, "Base85");

  return {
    name: variant,
    createEncoder(): BaseNEncoderState {
      const rem = new Uint8Array(4);
      let remLen = 0;
      let started = false;

      const encodeFullQuad = (b0: number, b1: number, b2: number, b3: number): string => {
        const value = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
        if (variant === "ascii85" && value === 0) {
          return "z";
        }
        return encodeQuad(value, alphabet);
      };

      return {
        encode(chunk: Uint8Array): string {
          if (chunk.byteLength === 0) {
            return "";
          }
          let out = "";
          if (delimiters && !started) {
            out += "<~";
            started = true;
          }
          let offset = 0;

          if (remLen > 0) {
            const need = 4 - remLen;
            const take = Math.min(need, chunk.byteLength);
            rem.set(chunk.subarray(0, take), remLen);
            remLen += take;
            offset += take;
            if (remLen === 4) {
              out += encodeFullQuad(rem[0]!, rem[1]!, rem[2]!, rem[3]!);
              remLen = 0;
            }
          }

          while (offset + 4 <= chunk.byteLength) {
            out += encodeFullQuad(
              chunk[offset]!,
              chunk[offset + 1]!,
              chunk[offset + 2]!,
              chunk[offset + 3]!,
            );
            offset += 4;
          }

          if (offset < chunk.byteLength) {
            remLen = chunk.byteLength - offset;
            rem.set(chunk.subarray(offset), 0);
          }

          return out;
        },
        flush(): string {
          let out = "";
          if (delimiters && !started) {
            out += "<~";
            started = true;
          }
          if (remLen > 0) {
            if (variant === "z85") {
              remLen = 0;
              throw new RangeError("Z85 input length must be a multiple of 4 bytes");
            }
            const b0 = rem[0]!;
            const b1 = remLen > 1 ? rem[1]! : 0;
            const b2 = remLen > 2 ? rem[2]! : 0;
            const value = ((b0 << 24) | (b1 << 16) | (b2 << 8)) >>> 0;
            out += encodeQuad(value, alphabet).slice(0, remLen + 1);
            remLen = 0;
          }
          if (delimiters) {
            out += "~>";
          }
          return out;
        },
      };
    },
    createDecoder(): BaseNDecoderState {
      const group = new Uint8Array(5);
      let groupLen = 0;
      // Delimiter state for ascii85 when delimiters: true
      // 0 = expecting '<', 1 = expecting '~', 2 = body, 3 = saw '~' (expecting '>'), 4 = ended
      let delimState = delimiters ? 0 : 2;

      return {
        decode(chunk: string | Uint8Array): Uint8Array {
          const len = getInputLength(chunk);
          if (len === 0) {
            return EMPTY_BYTES;
          }
          const maxBytes = (len + groupLen) * 4;
          const out = new Uint8Array(maxBytes);
          let outIndex = 0;

          for (let i = 0; i < len; i += 1) {
            const code = getCodeAt(chunk, i);

            if (delimState === 0) {
              if (ignoreWhitespace && isAsciiWhitespace(code)) {
                continue;
              }
              if (code !== 0x3c) {
                throw new SyntaxError("Expected Ascii85 opening delimiter \"<~\"");
              }
              delimState = 1;
              continue;
            }
            if (delimState === 1) {
              if (code !== 0x7e) {
                throw new SyntaxError("Expected Ascii85 opening delimiter \"<~\"");
              }
              delimState = 2;
              continue;
            }
            if (delimState === 3) {
              if (code !== 0x3e) {
                throw new SyntaxError("Expected \">\" after \"~\" in Ascii85 closing delimiter");
              }
              delimState = 4;
              continue;
            }
            if (delimState === 4) {
              if (ignoreWhitespace && isAsciiWhitespace(code)) {
                continue;
              }
              throw new SyntaxError("Unexpected character after Ascii85 closing delimiter \"~>\"");
            }

            if (ignoreWhitespace && isAsciiWhitespace(code)) {
              continue;
            }
            if (delimiters && code === 0x7e) {
              delimState = 3;
              continue;
            }
            if (variant === "ascii85" && code === 0x7a) {
              if (groupLen !== 0) {
                throw new SyntaxError("Unexpected \"z\" inside a Base85 5-character group");
              }
              out[outIndex] = 0;
              out[outIndex + 1] = 0;
              out[outIndex + 2] = 0;
              out[outIndex + 3] = 0;
              outIndex += 4;
              continue;
            }

            const value = code < 128 ? lookup[code]! : -1;
            if (value === -1) {
              throw new SyntaxError(`Invalid Base85 character "${String.fromCharCode(code)}"`);
            }
            group[groupLen] = value;
            groupLen += 1;
            if (groupLen === 5) {
              outIndex = decodeGroupToBytes(group, 5, out, outIndex);
              groupLen = 0;
            }
          }

          return outIndex === 0 ? EMPTY_BYTES : (outIndex === out.byteLength ? out : out.subarray(0, outIndex));
        },
        flush(): Uint8Array {
          if (delimiters && delimState !== 4) {
            throw new SyntaxError("Missing Ascii85 \"<~...~>\" delimiters");
          }
          if (groupLen === 0) {
            return EMPTY_BYTES;
          }
          if (variant === "z85") {
            groupLen = 0;
            throw new SyntaxError("Z85 encoded length must be a multiple of 5 characters");
          }
          if (groupLen === 1) {
            groupLen = 0;
            throw new SyntaxError("Invalid trailing single Base85 character at end of stream");
          }
          const out = new Uint8Array(3);
          const outIndex = decodeGroupToBytes(group, groupLen, out, 0);
          groupLen = 0;
          return out.subarray(0, outIndex);
        },
      };
    },
  };
}

/** Shorthand for `new BaseNEncoderStream(base85(options), options)`. */
export function encode<Input extends AllowSharedBufferSource = Uint8Array>(
  options: Base85EncodeOptions<Input> = {},
): BaseNEncoderStream<Input> {
  return new BaseNEncoderStream(base85(options), options);
}

/** Shorthand for `new BaseNDecoderStream(base85(options), options)`. */
export function decode<Input extends string | AllowSharedBufferSource = string>(
  options: Base85DecodeOptions<Input> = {},
): BaseNDecoderStream<Input> {
  return new BaseNDecoderStream(base85(options), options);
}
