import type { DigestAlgorithm, TransformStreamOptions } from "./types.js";
import { toUint8Array } from "./utils.js";

/** Options for {@link VerifyTransformStream}. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- named options type for future extension, mirroring DigestTransformStreamOptions
export interface VerifyTransformStreamOptions
  extends TransformStreamOptions<AllowSharedBufferSource, Uint8Array> {}

/**
 * Error thrown when a stream's digest does not match the expected value.
 * Neither the expected nor the actual digest is included in the message or
 * in any property: for HMAC verification, exposing the computed MAC could
 * serve as an oracle. Only the non-secret algorithm name is carried.
 */
export class DigestMismatchError extends Error {
  /** Name of the algorithm whose digest did not match (e.g. `"sha256"`). */
  readonly algorithm: string;

  /** Creates a mismatch error for the named algorithm. */
  constructor(algorithm: string) {
    super("Digest mismatch");
    this.name = "DigestMismatchError";
    this.algorithm = algorithm;
  }
}

/**
 * Compares two byte strings without an early return on the first differing
 * byte, for comparing digests and MACs. Returns `false` when the lengths
 * differ (unlike Node.js `crypto.timingSafeEqual`, which throws in that
 * case); the length itself is not hidden and is assumed to be public
 * information. Two empty inputs compare equal.
 *
 * This is best-effort only: strict constant time cannot be guaranteed in
 * the presence of JIT compilation, garbage collection, and caches. If
 * timing attacks are a realistic threat, perform verification inside a
 * trust boundary. Intended for fixed-length digest/MAC comparison; do not
 * use it to compare variable-length secrets.
 *
 * @throws {TypeError} If either input is not an `AllowSharedBufferSource`.
 */
export function timingSafeEqual(a: AllowSharedBufferSource, b: AllowSharedBufferSource): boolean {
  const aBytes = toUint8Array(a);
  const bBytes = toUint8Array(b);
  if (aBytes.byteLength !== bBytes.byteLength) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < aBytes.byteLength; i += 1) {
    difference |= aBytes[i]! ^ bBytes[i]!;
  }
  return difference === 0;
}

/**
 * `TransformStream` that passes byte chunks through unchanged while
 * computing an incremental digest, and verifies it against an expected
 * value when the input ends.
 *
 * **Data flows downstream before verification.** A mismatch is only known
 * at flush time, after every chunk has already been emitted. Combine this
 * stream with a temporary file or transactional write and discard the
 * result on error; do not let downstream side effects (database writes,
 * external sends) become irreversible before verification completes,
 * because discarding cannot undo them. In other words, do not cause
 * irreversible side effects with data that flowed before the authenticity
 * of the whole stream was established.
 *
 * If the stream is cancelled or aborted before flush, no verification
 * happens and no mismatch error is raised; do not treat cancellation as
 * successful verification.
 *
 * Passthrough and normalization semantics match `DigestTransformStream`:
 * byte content and order are preserved, chunks are normalized to
 * `Uint8Array`, `SharedArrayBuffer`-backed chunks are copied, and the hash
 * is updated synchronously before each chunk is enqueued. The comparison
 * uses the same best-effort core as {@link timingSafeEqual}; strict
 * constant time is not guaranteed.
 */
export class VerifyTransformStream extends TransformStream<AllowSharedBufferSource, Uint8Array> {
  /**
   * Creates a new verify transform stream.
   * @param algorithm Algorithm used to compute the digest.
   * @param expected Expected digest bytes; defensively copied, so later
   * mutation of the caller's buffer does not change the verdict.
   * @param options Optional queuing strategies.
   * @throws {TypeError} If `algorithm` is not a `DigestAlgorithm` or
   * `expected` is not an `AllowSharedBufferSource`.
   * @throws {RangeError} If `expected` is not `algorithm.byteLength` bytes.
   */
  constructor(
    algorithm: DigestAlgorithm,
    expected: AllowSharedBufferSource,
    options: VerifyTransformStreamOptions = {},
  ) {
    if (typeof algorithm !== "object" || algorithm === null
      || typeof algorithm.name !== "string"
      || typeof (algorithm as Record<string, unknown>).create !== "function"
      || typeof algorithm.byteLength !== "number") {
      throw new TypeError("Expected algorithm to be a DigestAlgorithm");
    }
    const normalized = toUint8Array(expected);
    if (normalized.byteLength !== algorithm.byteLength) {
      throw new RangeError(
        `Expected a ${algorithm.byteLength}-byte digest for algorithm "${algorithm.name}"`,
      );
    }
    // Explicit defensive copy: `toUint8Array()` alone returns ordinary
    // `Uint8Array` inputs as a shared view, so caller-side mutation after
    // construction would otherwise change the expected value. The copy is
    // taken only after the length check, so a wrongly sized (potentially
    // huge) buffer is rejected without allocating a copy of it.
    const expectedCopy = new Uint8Array(normalized);
    const hasher = algorithm.create();
    const algorithmName = algorithm.name;
    super({
      transform(chunk, controller) {
        const bytes = toUint8Array(chunk);
        hasher.update(bytes);
        controller.enqueue(bytes);
      },
      flush() {
        const actual = hasher.digest();
        const matches = timingSafeEqual(actual, expectedCopy);
        actual.fill(0);
        if (!matches) {
          throw new DigestMismatchError(algorithmName);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link VerifyTransformStream}. */
export function verify(
  algorithm: DigestAlgorithm,
  expected: AllowSharedBufferSource,
  options?: VerifyTransformStreamOptions,
): VerifyTransformStream {
  return new VerifyTransformStream(algorithm, expected, options);
}
