import { DigestTransformStream } from "../DigestTransformStream.js";
import type { DigestTransformStreamOptions } from "../DigestTransformStream.js";
import type { HmacCapableAlgorithm } from "../types.js";
import { createSha512Algorithm } from "./sha512Core.js";

/**
 * Creates a SHA-512 (FIPS 180-4) digest algorithm with a pure TypeScript
 * incremental implementation. SHA-512 is a cryptographic hash: compared
 * against a trusted digest value it detects deliberate tampering, unlike
 * the checksums in this package.
 *
 * The input length is counted with a `number`, so digests are exact for
 * inputs up to `Number.MAX_SAFE_INTEGER` bytes; behavior beyond that limit
 * is unspecified. The pure TypeScript hi/lo word arithmetic may be slower
 * than SHA-256.
 */
export function sha512(): HmacCapableAlgorithm {
  return createSha512Algorithm(
    "sha512",
    64,
    [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19],
    [0xf3bcc908, 0x84caa73b, 0xfe94f82b, 0x5f1d36f1, 0xade682d1, 0x2b3e6c1f, 0xfb41bd6b, 0x137e2179],
  );
}

/** Shorthand for `new DigestTransformStream(sha512(), options)`. */
export function digest(options?: DigestTransformStreamOptions): DigestTransformStream {
  return new DigestTransformStream(sha512(), options);
}
