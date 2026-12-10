/** Queuing strategies for a transform stream's writable and readable sides. */
export interface TransformStreamOptions<Input, Output> {
  /** Queuing strategy for the writable side. */
  writableStrategy?: QueuingStrategy<Input>
  /** Queuing strategy for the readable side. */
  readableStrategy?: QueuingStrategy<Output>
}

/**
 * Stateful incremental hasher created by a {@link DigestAlgorithm}.
 *
 * Contract: `digest()` is called exactly once, when the input stream ends.
 * Calling `update()` after `digest()` is not supported.
 */
export interface DigestHasher {
  /** Feeds the next chunk of input bytes into the hash computation. */
  update(chunk: Uint8Array): void
  /**
   * Finalizes the computation and returns the digest bytes.
   * Called exactly once per hasher; checksum algorithms (CRC32, CRC32C) return
   * their 32-bit value as 4 big-endian bytes.
   */
  digest(): Uint8Array
}

/** Pluggable digest algorithm capable of creating stateful incremental hashers. */
export interface DigestAlgorithm {
  /** Human-readable algorithm identifier (e.g. `"sha256"`, `"crc32"`, `"crc32c"`). */
  readonly name: string
  /** Length in bytes of the digests produced by this algorithm. */
  readonly byteLength: number
  /** Creates a fresh incremental hasher for one stream. */
  create(): DigestHasher
}
