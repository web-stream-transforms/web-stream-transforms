import { DigestTransformStream } from "../DigestTransformStream.js";
import type { DigestTransformStreamOptions } from "../DigestTransformStream.js";
import type { HmacCapableAlgorithm } from "../types.js";
import { createSha512Algorithm } from "./sha512Core.js";

/**
 * Creates a SHA-384 (FIPS 180-4) digest algorithm with a pure TypeScript
 * incremental implementation, sharing the SHA-512 core with its own initial
 * values and a truncated 48-byte output. SHA-384 is a cryptographic hash:
 * compared against a trusted digest value it detects deliberate tampering,
 * unlike the checksums in this package.
 * It is the hash behind Subresource Integrity `sha384-...` values.
 *
 * The input length is counted with a `number`, so digests are exact for
 * inputs up to `Number.MAX_SAFE_INTEGER` bytes; behavior beyond that limit
 * is unspecified. The pure TypeScript hi/lo word arithmetic may be slower
 * than SHA-256.
 */
export function sha384(): HmacCapableAlgorithm {
  return createSha512Algorithm(
    "sha384",
    48,
    [0xcbbb9d5d, 0x629a292a, 0x9159015a, 0x152fecd8, 0x67332667, 0x8eb44a87, 0xdb0c2e0d, 0x47b5481d],
    [0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4],
  );
}

/** Shorthand for `new DigestTransformStream(sha384(), options)`. */
export function digest(options?: DigestTransformStreamOptions): DigestTransformStream {
  return new DigestTransformStream(sha384(), options);
}
