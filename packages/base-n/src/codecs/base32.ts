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

/** Standard Base32 alphabet presets. */
export const BASE32_ALPHABETS = {
  /** Standard RFC 4648 Base32 alphabet (`A-Z`, `2-7`). */
  rfc4648: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
  /** RFC 4648 Extended Hex Base32 alphabet (`0-9`, `A-V`). */
  base32hex: "0123456789ABCDEFGHIJKLMNOPQRSTUV",
  /** Douglas Crockford's Base32 alphabet (`0-9`, `A-Z` excluding `I`, `L`, `O`, `U`). */
  crockford: "0123456789ABCDEFGHJKMNPQRSTVWXYZ",
} as const;

/** Preset name for `BASE32_ALPHABETS`. */
export type Base32AlphabetPreset = keyof typeof BASE32_ALPHABETS;

/** How the decoder handles trailing padding and non-zero trailing bits at end of stream. */
export type Base32LastChunkHandling = "loose" | "strict";

/** Options for the `base32()` codec. */
export interface Base32CodecOptions {
  /**
   * Alphabet preset name or custom 32-character ASCII alphabet string.
   * Defaults to `"rfc4648"`.
   */
  alphabet?: Base32AlphabetPreset | (string & {})
  /**
   * Whether to omit `"="` padding during encoding.
   * Defaults to `true` for `"crockford"` and `false` otherwise.
   */
  omitPadding?: boolean
  /**
   * Validation mode for the final block during decoding:
   * - `"loose"` (default): allows missing `"="` padding and ignores non-zero trailing bits.
   * - `"strict"`: requires canonical `"="` padding (unless `alphabet` is `"crockford"` with `omitPadding: true`) and rejects non-zero trailing bits.
   */
  lastChunkHandling?: Base32LastChunkHandling
  /** Whether decoding is case-insensitive. Defaults to `true`. */
  caseInsensitive?: boolean
  /** Whether to ignore ASCII whitespace during decoding. Defaults to `false`. */
  ignoreWhitespace?: boolean
}

/** Combined codec and encoder stream options for the Base32 `encode()` shorthand. */
export interface Base32EncodeOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends Base32CodecOptions, BaseNEncoderStreamOptions<Input> {}

/** Combined codec and decoder stream options for the Base32 `decode()` shorthand. */
export interface Base32DecodeOptions<Input extends string | AllowSharedBufferSource = string>
  extends Base32CodecOptions, BaseNDecoderStreamOptions<Input> {}

function buildBase32Lookup(alphabet: string, isCrockford: boolean, caseInsensitive: boolean): Int16Array {
  const lookup = validateAsciiAlphabet(alphabet, 32, "Base32", "=");
  if (caseInsensitive) {
    for (let i = 0; i < 32; i += 1) {
      const code = alphabet.charCodeAt(i);
      if (code >= 0x41 && code <= 0x5a && lookup[code + 32] === -1) {
        lookup[code + 32] = i;
      }
      else if (code >= 0x61 && code <= 0x7a && lookup[code - 32] === -1) {
        lookup[code - 32] = i;
      }
    }
  }
  if (isCrockford) {
    // Crockford aliases: O/o -> 0, I/i/L/l -> 1
    lookup[0x4f] = 0;
    lookup[0x6f] = 0;
    lookup[0x49] = 1;
    lookup[0x69] = 1;
    lookup[0x4c] = 1;
    lookup[0x6c] = 1;
  }
  return lookup;
}

function resolveBase32Alphabet(option: Base32AlphabetPreset | (string & {}) | undefined): {
  alphabet: string
  isCrockford: boolean
} {
  if (option === undefined || option === "rfc4648") {
    return { alphabet: BASE32_ALPHABETS.rfc4648, isCrockford: false };
  }
  if (option === "base32hex") {
    return { alphabet: BASE32_ALPHABETS.base32hex, isCrockford: false };
  }
  if (option === "crockford") {
    return { alphabet: BASE32_ALPHABETS.crockford, isCrockford: true };
  }
  return { alphabet: option, isCrockford: false };
}

function decodeBase32Group(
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
  const v4 = group[4]!;
  const v5 = group[5]!;
  const v6 = group[6]!;
  const v7 = group[7]!;

  if (dataCount === 8 && padCount === 0) {
    out[outIndex] = (v0 << 3) | (v1 >>> 2);
    out[outIndex + 1] = ((v1 & 0x03) << 6) | (v2 << 1) | (v3 >>> 4);
    out[outIndex + 2] = ((v3 & 0x0f) << 4) | (v4 >>> 1);
    out[outIndex + 3] = ((v4 & 0x01) << 7) | (v5 << 2) | (v6 >>> 3);
    out[outIndex + 4] = ((v6 & 0x07) << 5) | v7;
    return outIndex + 5;
  }

  if (dataCount === 2) {
    if (strict && (v1 & 0x03) !== 0) {
      throw new SyntaxError("Non-zero trailing bits in Base32 input");
    }
    out[outIndex] = (v0 << 3) | (v1 >>> 2);
    return outIndex + 1;
  }

  if (dataCount === 4) {
    if (strict && (v3 & 0x0f) !== 0) {
      throw new SyntaxError("Non-zero trailing bits in Base32 input");
    }
    out[outIndex] = (v0 << 3) | (v1 >>> 2);
    out[outIndex + 1] = ((v1 & 0x03) << 6) | (v2 << 1) | (v3 >>> 4);
    return outIndex + 2;
  }

  if (dataCount === 5) {
    if (strict && (v4 & 0x01) !== 0) {
      throw new SyntaxError("Non-zero trailing bits in Base32 input");
    }
    out[outIndex] = (v0 << 3) | (v1 >>> 2);
    out[outIndex + 1] = ((v1 & 0x03) << 6) | (v2 << 1) | (v3 >>> 4);
    out[outIndex + 2] = ((v3 & 0x0f) << 4) | (v4 >>> 1);
    return outIndex + 3;
  }

  if (dataCount === 7) {
    if (strict && (v6 & 0x07) !== 0) {
      throw new SyntaxError("Non-zero trailing bits in Base32 input");
    }
    out[outIndex] = (v0 << 3) | (v1 >>> 2);
    out[outIndex + 1] = ((v1 & 0x03) << 6) | (v2 << 1) | (v3 >>> 4);
    out[outIndex + 2] = ((v3 & 0x0f) << 4) | (v4 >>> 1);
    out[outIndex + 3] = ((v4 & 0x01) << 7) | (v5 << 2) | (v6 >>> 3);
    return outIndex + 4;
  }

  throw new SyntaxError("Invalid Base32 input length");
}

/**
 * Creates a streaming Base32 (RFC 4648 / Base32hex / Crockford) codec with O(1) memory overhead.
 * @param options Optional alphabet, padding, and validation settings.
 */
export function base32(options: Base32CodecOptions = {}): BaseNCodec {
  const { alphabet, isCrockford } = resolveBase32Alphabet(options.alphabet);
  const omitPadding = options.omitPadding ?? isCrockford;
  const lastChunkHandling = options.lastChunkHandling ?? "loose";
  if (lastChunkHandling !== "loose" && lastChunkHandling !== "strict") {
    throw new RangeError(`Invalid lastChunkHandling "${String(lastChunkHandling)}"; expected "loose" or "strict"`);
  }
  const caseInsensitive = options.caseInsensitive ?? true;
  const ignoreWhitespace = options.ignoreWhitespace ?? false;
  const lookup = buildBase32Lookup(alphabet, isCrockford, caseInsensitive);

  return {
    name: "base32",
    createEncoder(): BaseNEncoderState {
      const rem = new Uint8Array(5);
      let remLen = 0;

      return {
        encode(chunk: Uint8Array): string {
          if (chunk.byteLength === 0) {
            return "";
          }
          let out = "";
          let offset = 0;

          if (remLen > 0) {
            const need = 5 - remLen;
            const take = Math.min(need, chunk.byteLength);
            rem.set(chunk.subarray(0, take), remLen);
            remLen += take;
            offset += take;
            if (remLen === 5) {
              const b0 = rem[0]!;
              const b1 = rem[1]!;
              const b2 = rem[2]!;
              const b3 = rem[3]!;
              const b4 = rem[4]!;
              out += alphabet.charAt(b0 >>> 3)
                + alphabet.charAt(((b0 & 0x07) << 2) | (b1 >>> 6))
                + alphabet.charAt((b1 >>> 1) & 0x1f)
                + alphabet.charAt(((b1 & 0x01) << 4) | (b2 >>> 4))
                + alphabet.charAt(((b2 & 0x0f) << 1) | (b3 >>> 7))
                + alphabet.charAt((b3 >>> 2) & 0x1f)
                + alphabet.charAt(((b3 & 0x03) << 3) | (b4 >>> 5))
                + alphabet.charAt(b4 & 0x1f);
              remLen = 0;
            }
          }

          while (offset + 5 <= chunk.byteLength) {
            const b0 = chunk[offset]!;
            const b1 = chunk[offset + 1]!;
            const b2 = chunk[offset + 2]!;
            const b3 = chunk[offset + 3]!;
            const b4 = chunk[offset + 4]!;
            out += alphabet.charAt(b0 >>> 3)
              + alphabet.charAt(((b0 & 0x07) << 2) | (b1 >>> 6))
              + alphabet.charAt((b1 >>> 1) & 0x1f)
              + alphabet.charAt(((b1 & 0x01) << 4) | (b2 >>> 4))
              + alphabet.charAt(((b2 & 0x0f) << 1) | (b3 >>> 7))
              + alphabet.charAt((b3 >>> 2) & 0x1f)
              + alphabet.charAt(((b3 & 0x03) << 3) | (b4 >>> 5))
              + alphabet.charAt(b4 & 0x1f);
            offset += 5;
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
          const b1 = remLen > 1 ? rem[1]! : 0;
          const b2 = remLen > 2 ? rem[2]! : 0;
          const b3 = remLen > 3 ? rem[3]! : 0;
          let out: string;

          if (remLen === 1) {
            out = alphabet.charAt(b0 >>> 3)
              + alphabet.charAt((b0 & 0x07) << 2)
              + (omitPadding ? "" : "======");
          }
          else if (remLen === 2) {
            out = alphabet.charAt(b0 >>> 3)
              + alphabet.charAt(((b0 & 0x07) << 2) | (b1 >>> 6))
              + alphabet.charAt((b1 >>> 1) & 0x1f)
              + alphabet.charAt((b1 & 0x01) << 4)
              + (omitPadding ? "" : "====");
          }
          else if (remLen === 3) {
            out = alphabet.charAt(b0 >>> 3)
              + alphabet.charAt(((b0 & 0x07) << 2) | (b1 >>> 6))
              + alphabet.charAt((b1 >>> 1) & 0x1f)
              + alphabet.charAt(((b1 & 0x01) << 4) | (b2 >>> 4))
              + alphabet.charAt((b2 & 0x0f) << 1)
              + (omitPadding ? "" : "===");
          }
          else {
            out = alphabet.charAt(b0 >>> 3)
              + alphabet.charAt(((b0 & 0x07) << 2) | (b1 >>> 6))
              + alphabet.charAt((b1 >>> 1) & 0x1f)
              + alphabet.charAt(((b1 & 0x01) << 4) | (b2 >>> 4))
              + alphabet.charAt(((b2 & 0x0f) << 1) | (b3 >>> 7))
              + alphabet.charAt((b3 >>> 2) & 0x1f)
              + alphabet.charAt((b3 & 0x03) << 3)
              + (omitPadding ? "" : "=");
          }

          remLen = 0;
          return out;
        },
      };
    },
    createDecoder(): BaseNDecoderState {
      const group = new Uint8Array(8);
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
          const maxBytes = Math.ceil((len + dataCount + padCount) / 8) * 5;
          const out = new Uint8Array(maxBytes);
          let outIndex = 0;

          for (let i = 0; i < len; i += 1) {
            const code = getCodeAt(chunk, i);
            if (ignoreWhitespace && isAsciiWhitespace(code)) {
              continue;
            }
            if (isCrockford && code === 0x2d) {
              continue;
            }
            if (ended) {
              throw new SyntaxError("Unexpected character after Base32 padding");
            }
            if (code === 0x3d) {
              padCount += 1;
              if (dataCount + padCount === 8) {
                outIndex = decodeBase32Group(group, dataCount, padCount, strict, out, outIndex);
                dataCount = 0;
                padCount = 0;
                ended = true;
              }
              continue;
            }
            if (padCount > 0) {
              throw new SyntaxError("Unexpected character after Base32 padding");
            }
            const value = code < 128 ? lookup[code]! : -1;
            if (value === -1) {
              throw new SyntaxError(`Invalid Base32 character "${String.fromCharCode(code)}"`);
            }
            group[dataCount] = value;
            dataCount += 1;
            if (dataCount === 8) {
              outIndex = decodeBase32Group(group, 8, 0, strict, out, outIndex);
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
            throw new SyntaxError("Incomplete Base32 padding at end of stream");
          }
          if (strict && !omitPadding) {
            throw new SyntaxError("Missing Base32 padding at end of stream");
          }
          const out = new Uint8Array(4);
          const outIndex = decodeBase32Group(group, dataCount, 0, strict, out, 0);
          dataCount = 0;
          return out.subarray(0, outIndex);
        },
      };
    },
  };
}

/** Shorthand for `new BaseNEncoderStream(base32(options), options)`. */
export function encode<Input extends AllowSharedBufferSource = Uint8Array>(
  options: Base32EncodeOptions<Input> = {},
): BaseNEncoderStream<Input> {
  return new BaseNEncoderStream(base32(options), options);
}

/** Shorthand for `new BaseNDecoderStream(base32(options), options)`. */
export function decode<Input extends string | AllowSharedBufferSource = string>(
  options: Base32DecodeOptions<Input> = {},
): BaseNDecoderStream<Input> {
  return new BaseNDecoderStream(base32(options), options);
}
