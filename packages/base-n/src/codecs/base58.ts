import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import type {
  BaseNCodec,
  BaseNDecoderState,
  BaseNDecoderStreamOptions,
  BaseNEncoderState,
  BaseNEncoderStreamOptions,
} from "../types.js";
import { concatBytes, EMPTY_BYTES, getCodeAt, getInputLength, isAsciiWhitespace, validateAsciiAlphabet } from "../utils.js";

/** Standard Base58 alphabet presets. */
export const BASE58_ALPHABETS = {
  /** Bitcoin / IPFS / Solana Base58 alphabet. */
  bitcoin: "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz",
  /** Ripple (XRP) Base58 alphabet. */
  ripple: "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz",
  /** Flickr short-URL Base58 alphabet. */
  flickr: "123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ",
} as const;

/** Preset name for `BASE58_ALPHABETS`. */
export type Base58AlphabetPreset = keyof typeof BASE58_ALPHABETS;

/** Default maximum buffered payload size for Base58 (1 MiB). */
export const DEFAULT_BASE58_MAX_BYTES = 1024 * 1024;

/** Options for the `base58()` codec. */
export interface Base58CodecOptions {
  /**
   * Alphabet preset name or custom 58-character ASCII alphabet string.
   * Defaults to `"bitcoin"`.
   */
  alphabet?: Base58AlphabetPreset | (string & {})
  /**
   * Enables Base58Check mode: appends a 4-byte double-SHA-256 checksum on encode
   * and verifies and strips it on decode (using Web Crypto `crypto.subtle.digest("SHA-256", ...)`).
   * Defaults to `false`.
   */
  check?: boolean
  /**
   * Maximum number of payload bytes allowed to be buffered before throwing a `RangeError`.
   * Because Base58 is a whole-message radix-58 conversion (58 is not a power of 2),
   * the entire message must be buffered until `flush()`. For large sequences of independent
   * values, pair with `mode: "record"` on `BaseNEncoderStream` / `BaseNDecoderStream`.
   * Defaults to `1048576` (1 MiB).
   */
  maxBytes?: number
  /** Whether to ignore ASCII whitespace during decoding. Defaults to `false`. */
  ignoreWhitespace?: boolean
}

/** Combined codec and encoder stream options for the Base58 `encode()` shorthand. */
export interface Base58EncodeOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends Base58CodecOptions, BaseNEncoderStreamOptions<Input> {}

/** Combined codec and decoder stream options for the Base58 `decode()` shorthand. */
export interface Base58DecodeOptions<Input extends string | AllowSharedBufferSource = string>
  extends Base58CodecOptions, BaseNDecoderStreamOptions<Input> {}

function resolveBase58Alphabet(option: Base58AlphabetPreset | (string & {}) | undefined): string {
  if (option === undefined || option === "bitcoin") {
    return BASE58_ALPHABETS.bitcoin;
  }
  if (option === "ripple") {
    return BASE58_ALPHABETS.ripple;
  }
  if (option === "flickr") {
    return BASE58_ALPHABETS.flickr;
  }
  return option;
}

async function doubleSha256Checksum(bytes: Uint8Array): Promise<Uint8Array> {
  // Ensure an ArrayBuffer-backed Uint8Array for Web Crypto compatibility.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const first = await crypto.subtle.digest("SHA-256", copy);
  const second = await crypto.subtle.digest("SHA-256", first);
  return new Uint8Array(second, 0, 4);
}

function encodeBase58Bytes(bytes: Uint8Array, alphabet: string): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  let zeros = 0;
  while (zeros < bytes.byteLength && bytes[zeros] === 0) {
    zeros += 1;
  }

  let value = 0n;
  for (let i = zeros; i < bytes.byteLength; i += 1) {
    value = (value << 8n) | BigInt(bytes[i]!);
  }

  const digits: string[] = [];
  while (value > 0n) {
    const rem = Number(value % 58n);
    digits.push(alphabet.charAt(rem));
    value /= 58n;
  }

  const zeroChar = alphabet.charAt(0);
  let result = zeroChar.repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    result += digits[i]!;
  }
  return result;
}

function decodeBase58Digits(digits: Uint8Array): Uint8Array {
  if (digits.byteLength === 0) {
    return EMPTY_BYTES;
  }
  let zeros = 0;
  while (zeros < digits.byteLength && digits[zeros] === 0) {
    zeros += 1;
  }

  let value = 0n;
  for (let i = zeros; i < digits.byteLength; i += 1) {
    value = value * 58n + BigInt(digits[i]!);
  }

  const bytes: number[] = [];
  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }

  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[zeros + i] = bytes[bytes.length - 1 - i]!;
  }
  return out;
}

/**
 * Creates a Base58 / Base58Check codec.
 *
 * Because 58 is not a power of 2, standard Base58 converts the entire input as a single
 * big-endian integer and therefore buffers until `flush()` (guarded by `maxBytes`).
 * To process unbounded streams of independent Base58 values in O(1) memory, pass
 * `{ mode: "record" }` to `BaseNEncoderStream` / `BaseNDecoderStream`.
 *
 * @param options Optional alphabet, Base58Check checksum, `maxBytes`, and whitespace settings.
 */
export function base58(options: Base58CodecOptions = {}): BaseNCodec {
  const alphabet = resolveBase58Alphabet(options.alphabet);
  const check = options.check ?? false;
  const maxBytes = options.maxBytes ?? DEFAULT_BASE58_MAX_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("maxBytes must be a positive safe integer");
  }
  const ignoreWhitespace = options.ignoreWhitespace ?? false;
  const lookup = validateAsciiAlphabet(alphabet, 58, "Base58");
  const maxEncodedChars = Math.ceil((maxBytes + (check ? 4 : 0)) * 1.38) + 8;

  return {
    name: check ? "base58check" : "base58",
    createEncoder(): BaseNEncoderState {
      const chunks: Uint8Array[] = [];
      let totalLength = 0;

      return {
        encode(chunk: Uint8Array): string {
          if (chunk.byteLength === 0) {
            return "";
          }
          totalLength += chunk.byteLength;
          if (totalLength > maxBytes) {
            throw new RangeError(`Base58 input exceeds maxBytes limit (${maxBytes})`);
          }
          chunks.push(chunk.slice());
          return "";
        },
        flush(): string | Promise<string> {
          const payload = concatBytes(chunks, totalLength);
          chunks.length = 0;
          totalLength = 0;

          if (!check) {
            return encodeBase58Bytes(payload, alphabet);
          }
          return doubleSha256Checksum(payload).then((checksum) => {
            const full = new Uint8Array(payload.byteLength + 4);
            full.set(payload, 0);
            full.set(checksum, payload.byteLength);
            return encodeBase58Bytes(full, alphabet);
          });
        },
      };
    },
    createDecoder(): BaseNDecoderState {
      const digitChunks: Uint8Array[] = [];
      let totalDigits = 0;

      return {
        decode(chunk: string | Uint8Array): Uint8Array {
          const len = getInputLength(chunk);
          if (len === 0) {
            return EMPTY_BYTES;
          }
          const digits = new Uint8Array(len);
          let count = 0;

          for (let i = 0; i < len; i += 1) {
            const code = getCodeAt(chunk, i);
            if (ignoreWhitespace && isAsciiWhitespace(code)) {
              continue;
            }
            const value = code < 128 ? lookup[code]! : -1;
            if (value === -1) {
              throw new SyntaxError(`Invalid Base58 character "${String.fromCharCode(code)}"`);
            }
            digits[count] = value;
            count += 1;
          }

          if (count > 0) {
            totalDigits += count;
            if (totalDigits > maxEncodedChars) {
              throw new RangeError(`Base58 encoded input exceeds maxBytes limit (${maxBytes})`);
            }
            digitChunks.push(count === len ? digits : digits.subarray(0, count));
          }

          return EMPTY_BYTES;
        },
        flush(): Uint8Array | Promise<Uint8Array> {
          const allDigits = concatBytes(digitChunks, totalDigits);
          digitChunks.length = 0;
          totalDigits = 0;

          if (!check) {
            const decoded = decodeBase58Digits(allDigits);
            if (decoded.byteLength > maxBytes) {
              throw new RangeError(`Base58 decoded output exceeds maxBytes limit (${maxBytes})`);
            }
            return decoded;
          }

          const decoded = decodeBase58Digits(allDigits);
          if (decoded.byteLength < 4) {
            throw new SyntaxError("Base58Check input is too short to contain a 4-byte checksum");
          }
          const payload = decoded.subarray(0, decoded.byteLength - 4);
          if (payload.byteLength > maxBytes) {
            throw new RangeError(`Base58Check decoded payload exceeds maxBytes limit (${maxBytes})`);
          }
          const expected = decoded.subarray(decoded.byteLength - 4);
          return doubleSha256Checksum(payload).then((actual) => {
            for (let i = 0; i < 4; i += 1) {
              if (actual[i] !== expected[i]) {
                throw new SyntaxError("Invalid Base58Check checksum");
              }
            }
            return payload;
          });
        },
      };
    },
  };
}

/** Shorthand for `new BaseNEncoderStream(base58(options), options)`. */
export function encode<Input extends AllowSharedBufferSource = Uint8Array>(
  options: Base58EncodeOptions<Input> = {},
): BaseNEncoderStream<Input> {
  return new BaseNEncoderStream(base58(options), options);
}

/** Shorthand for `new BaseNDecoderStream(base58(options), options)`. */
export function decode<Input extends string | AllowSharedBufferSource = string>(
  options: Base58DecodeOptions<Input> = {},
): BaseNDecoderStream<Input> {
  return new BaseNDecoderStream(base58(options), options);
}
