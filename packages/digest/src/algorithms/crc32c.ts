import { DigestTransformStream } from "../DigestTransformStream.js";
import type { DigestTransformStreamOptions } from "../DigestTransformStream.js";
import type { DigestAlgorithm } from "../types.js";
import { createCrc32Algorithm } from "./crc32Core.js";

/**
 * Creates a CRC32C (Castagnoli, reflected polynomial `0x82F63B78`) checksum
 * algorithm, as used by iSCSI (RFC 3720) and several storage systems. CRC32C
 * detects accidental data corruption only; it is not a cryptographic hash and
 * must not be used to detect deliberate tampering. The digest is the 32-bit
 * checksum as 4 big-endian bytes (the check value for the ASCII string
 * `"123456789"` is `0xE3069283`).
 */
export function crc32c(): DigestAlgorithm {
  return createCrc32Algorithm("crc32c", 0x82f63b78);
}

/** Shorthand for `new DigestTransformStream(crc32c(), options)`. */
export function digest(options?: DigestTransformStreamOptions): DigestTransformStream {
  return new DigestTransformStream(crc32c(), options);
}
