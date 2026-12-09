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

/** Standard Base64 alphabet presets (RFC 4648). */
export const BASE64_ALPHABETS = {
  /** Standard RFC 4648 Base64 alphabet (`+`, `/`). */
  base64: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
  /** URL- and filename-safe RFC 4648 Base64 alphabet (`-`, `_`). */
  base64url: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
} as const;

/** Preset name for `BASE64_ALPHABETS`. */
export type Base64AlphabetPreset = keyof typeof BASE64_ALPHABETS;

/** How the decoder handles trailing padding and non-zero trailing bits at end of stream. */
export type Base64LastChunkHandling = "loose" | "strict";

/** Options for the `base64()` codec. */
export interface Base64CodecOptions {
  /**
   * Alphabet preset name or custom 64-character ASCII alphabet string.
   * Defaults to `"base64"`.
   */
  alphabet?: Base64AlphabetPreset | (string & {})
  /** Whether to omit `"="` padding during encoding. Defaults to `false`. */
  omitPadding?: boolean
  /**
   * Validation mode for the final block during decoding:
   * - `"loose"` (default): allows missing `"="` padding and ignores non-zero trailing bits.
   * - `"strict"`: requires canonical `"="` padding and rejects non-zero trailing bits.
   */
  lastChunkHandling?: Base64LastChunkHandling
  /**
   * Whether to ignore ASCII whitespace (space, tab, LF, FF, CR) during decoding.
   * Defaults to `true` (matching `Uint8Array.fromBase64` / MIME / PEM).
   */
  ignoreWhitespace?: boolean
}

/** Combined codec and encoder stream options for the Base64 `encode()` shorthand. */
export interface Base64EncodeOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends Base64CodecOptions, BaseNEncoderStreamOptions<Input> {}

/** Combined codec and decoder stream options for the Base64 `decode()` shorthand. */
export interface Base64DecodeOptions<Input extends string | AllowSharedBufferSource = string>
  extends Base64CodecOptions, BaseNDecoderStreamOptions<Input> {}

function resolveBase64Alphabet(option: Base64AlphabetPreset | (string & {}) | undefined): string {
  if (option === undefined || option === "base64") {
    return BASE64_ALPHABETS.base64;
  }
  if (option === "base64url") {
    return BASE64_ALPHABETS.base64url;
  }
  return option;
}

function decodeBase64Group(
  group: Uint8Array,
  dataCount: number,
  padCount: number,
  strict: boolean,
  out: Uint8Array,
  outIndex: number,
): number {
  const v0 = group[0]!;
  const v1 = group[1]!;
  const v2 = group[2]!;
  const v3 = group[3]!;

  if (dataCount === 4 && padCount === 0) {
    out[outIndex] = (v0 << 2) | (v1 >>> 4);
    out[outIndex + 1] = ((v1 & 0x0f) << 4) | (v2 >>> 2);
    out[outIndex + 2] = ((v2 & 0x03) << 6) | v3;
    return outIndex + 3;
  }

  if (dataCount === 2) {
    if (strict && (v1 & 0x0f) !== 0) {
      throw new SyntaxError("Non-zero trailing bits in Base64 input");
    }
    out[outIndex] = (v0 << 2) | (v1 >>> 4);
    return outIndex + 1;
  }

  if (dataCount === 3) {
    if (strict && (v2 & 0x03) !== 0) {
      throw new SyntaxError("Non-zero trailing bits in Base64 input");
    }
    out[outIndex] = (v0 << 2) | (v1 >>> 4);
    out[outIndex + 1] = ((v1 & 0x0f) << 4) | (v2 >>> 2);
    return outIndex + 2;
  }

  throw new SyntaxError("Invalid Base64 input length");
}

/**
 * Creates a streaming Base64 / Base64URL (RFC 4648) codec with O(1) memory overhead.
 * @param options Optional alphabet, padding, whitespace, and validation settings.
 */
export function base64(options: Base64CodecOptions = {}): BaseNCodec {
  const alphabet = resolveBase64Alphabet(options.alphabet);
  const omitPadding = options.omitPadding ?? false;
  const lastChunkHandling = options.lastChunkHandling ?? "loose";
  if (lastChunkHandling !== "loose" && lastChunkHandling !== "strict") {
    throw new RangeError(`Invalid lastChunkHandling "${String(lastChunkHandling)}"; expected "loose" or "strict"`);
  }
  const ignoreWhitespace = options.ignoreWhitespace ?? true;
  const lookup = validateAsciiAlphabet(alphabet, 64, "Base64", "=");

  return {
    name: "base64",
    createEncoder(): BaseNEncoderState {
      const rem = new Uint8Array(3);
      let remLen = 0;

      return {
        encode(chunk: Uint8Array): string {
          if (chunk.byteLength === 0) {
            return "";
          }
          let out = "";
          let offset = 0;

          if (remLen > 0) {
            const need = 3 - remLen;
            const take = Math.min(need, chunk.byteLength);
            rem.set(chunk.subarray(0, take), remLen);
            remLen += take;
            offset += take;
            if (remLen === 3) {
              const b0 = rem[0]!;
              const b1 = rem[1]!;
              const b2 = rem[2]!;
              out += alphabet.charAt(b0 >>> 2)
                + alphabet.charAt(((b0 & 0x03) << 4) | (b1 >>> 4))
                + alphabet.charAt(((b1 & 0x0f) << 2) | (b2 >>> 6))
                + alphabet.charAt(b2 & 0x3f);
              remLen = 0;
            }
          }

          while (offset + 3 <= chunk.byteLength) {
            const b0 = chunk[offset]!;
            const b1 = chunk[offset + 1]!;
            const b2 = chunk[offset + 2]!;
            out += alphabet.charAt(b0 >>> 2)
              + alphabet.charAt(((b0 & 0x03) << 4) | (b1 >>> 4))
              + alphabet.charAt(((b1 & 0x0f) << 2) | (b2 >>> 6))
              + alphabet.charAt(b2 & 0x3f);
            offset += 3;
          }

          if (offset < chunk.byteLength) {
            remLen = chunk.byteLength - offset;
            rem.set(chunk.subarray(offset), 0);
          }

          return out;
        },
        flush(): string {
          if (remLen === 0) {
            return "";
          }
          const b0 = rem[0]!;
          let out: string;
          if (remLen === 1) {
            out = alphabet.charAt(b0 >>> 2)
              + alphabet.charAt((b0 & 0x03) << 4)
              + (omitPadding ? "" : "==");
          }
          else {
            const b1 = rem[1]!;
            out = alphabet.charAt(b0 >>> 2)
              + alphabet.charAt(((b0 & 0x03) << 4) | (b1 >>> 4))
              + alphabet.charAt((b1 & 0x0f) << 2)
              + (omitPadding ? "" : "=");
          }
          remLen = 0;
          return out;
        },
      };
    },
    createDecoder(): BaseNDecoderState {
      const group = new Uint8Array(4);
      let dataCount = 0;
      let padCount = 0;
      let ended = false;
      const strict = lastChunkHandling === "strict";

      return {
        decode(chunk: string | Uint8Array): Uint8Array {
          const len = getInputLength(chunk);
          if (len === 0) {
            return EMPTY_BYTES;
          }
          const maxBytes = Math.ceil((len + dataCount + padCount) / 4) * 3;
          const out = new Uint8Array(maxBytes);
          let outIndex = 0;

          for (let i = 0; i < len; i += 1) {
            const code = getCodeAt(chunk, i);
            if (ignoreWhitespace && isAsciiWhitespace(code)) {
              continue;
            }
            if (ended) {
              throw new SyntaxError("Unexpected character after Base64 padding");
            }
            if (code === 0x3d) {
              padCount += 1;
              if (dataCount + padCount === 4) {
                outIndex = decodeBase64Group(group, dataCount, padCount, strict, out, outIndex);
                dataCount = 0;
                padCount = 0;
                ended = true;
              }
              continue;
            }
            if (padCount > 0) {
              throw new SyntaxError("Unexpected character after Base64 padding");
            }
            const value = code < 128 ? lookup[code]! : -1;
            if (value === -1) {
              throw new SyntaxError(`Invalid Base64 character "${String.fromCharCode(code)}"`);
            }
            group[dataCount] = value;
            dataCount += 1;
            if (dataCount === 4) {
              outIndex = decodeBase64Group(group, 4, 0, strict, out, outIndex);
              dataCount = 0;
            }
          }

          return outIndex === 0 ? EMPTY_BYTES : (outIndex === out.byteLength ? out : out.subarray(0, outIndex));
        },
        flush(): Uint8Array {
          if (dataCount === 0 && padCount === 0) {
            return EMPTY_BYTES;
          }
          if (padCount > 0) {
            throw new SyntaxError("Incomplete Base64 padding at end of stream");
          }
          if (strict) {
            throw new SyntaxError("Missing Base64 padding at end of stream");
          }
          const out = new Uint8Array(2);
          const outIndex = decodeBase64Group(group, dataCount, 0, strict, out, 0);
          dataCount = 0;
          return out.subarray(0, outIndex);
        },
      };
    },
  };
}

/** Shorthand for `new BaseNEncoderStream(base64(options), options)`. */
export function encode<Input extends AllowSharedBufferSource = Uint8Array>(
  options: Base64EncodeOptions<Input> = {},
): BaseNEncoderStream<Input> {
  return new BaseNEncoderStream(base64(options), options);
}

/** Shorthand for `new BaseNDecoderStream(base64(options), options)`. */
export function decode<Input extends string | AllowSharedBufferSource = string>(
  options: Base64DecodeOptions<Input> = {},
): BaseNDecoderStream<Input> {
  return new BaseNDecoderStream(base64(options), options);
}
