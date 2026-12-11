import { DigestTransformStream } from "../DigestTransformStream.js";
import type { DigestTransformStreamOptions } from "../DigestTransformStream.js";
import type { DigestAlgorithm, DigestHasher } from "../types.js";

const MOD_ADLER = 65521;
// Largest number of bytes that can be accumulated before the deferred
// modulo must be taken, assuming `a` and `b` start below MOD_ADLER and the
// accumulators are uint32. Within such a segment `b` exceeds 2^31, so the
// accumulators are kept as plain `number`s and never truncated with signed
// bitwise operators (`| 0` would overflow to negative values; with `| 0`
// the limit would be 3854 instead).
const NMAX = 5552;

class Adler32Hasher implements DigestHasher {
  private a = 1;
  private b = 0;

  update(chunk: Uint8Array): void {
    let a = this.a;
    let b = this.b;
    let offset = 0;
    // Process in segments of at most NMAX bytes, taking the modulo at the
    // end of every segment. Each update() therefore also ends with `a` and
    // `b` reduced, so the next segment always starts from reduced values
    // regardless of chunk boundaries.
    while (offset < chunk.byteLength) {
      const end = Math.min(offset + NMAX, chunk.byteLength);
      for (let i = offset; i < end; i += 1) {
        a += chunk[i]!;
        b += a;
      }
      a %= MOD_ADLER;
      b %= MOD_ADLER;
      offset = end;
    }
    this.a = a;
    this.b = b;
  }

  digest(): Uint8Array {
    // `(b << 16) | a` could go negative as a signed 32-bit value, so the
    // big-endian bytes are assembled from the halves directly.
    return new Uint8Array([this.b >>> 8, this.b & 0xff, this.a >>> 8, this.a & 0xff]);
  }
}

/**
 * Creates an Adler-32 (RFC 1950, the zlib checksum) algorithm. Adler-32
 * detects accidental data corruption only; it is not a cryptographic hash
 * and must not be used to detect deliberate tampering. It is also weak for
 * short inputs, so prefer CRC32/CRC32C unless zlib compatibility is the
 * point. The digest is the 32-bit checksum as 4 big-endian bytes (the check
 * value for the ASCII string `"Wikipedia"` is `0x11E60398`).
 */
export function adler32(): DigestAlgorithm {
  return {
    name: "adler32",
    byteLength: 4,
    create(): DigestHasher {
      return new Adler32Hasher();
    },
  };
}

/** Shorthand for `new DigestTransformStream(adler32(), options)`. */
export function digest(options?: DigestTransformStreamOptions): DigestTransformStream {
  return new DigestTransformStream(adler32(), options);
}
