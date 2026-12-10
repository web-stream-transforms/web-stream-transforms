import { DigestTransformStream } from "../DigestTransformStream.js";
import type { DigestTransformStreamOptions } from "../DigestTransformStream.js";
import type { DigestAlgorithm } from "../types.js";
import { createCrc32Algorithm } from "./crc32Core.js";

/**
 * Creates a CRC32 (IEEE 802.3, reflected polynomial `0xEDB88320`) checksum
 * algorithm. CRC32 detects accidental data corruption only; it is not a
 * cryptographic hash and must not be used to detect deliberate tampering.
 * The digest is the 32-bit checksum as 4 big-endian bytes (the check value for
 * the ASCII string `"123456789"` is `0xCBF43926`).
 */
export function crc32(): DigestAlgorithm {
  return createCrc32Algorithm("crc32", 0xedb88320);
}

/** Shorthand for `new DigestTransformStream(crc32(), options)`. */
export function digest(options?: DigestTransformStreamOptions): DigestTransformStream {
  return new DigestTransformStream(crc32(), options);
}
