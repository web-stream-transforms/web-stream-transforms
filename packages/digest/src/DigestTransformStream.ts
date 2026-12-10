import type { DigestAlgorithm, TransformStreamOptions } from "./types.js";
import { toUint8Array } from "./utils.js";

/** Options for {@link DigestTransformStream}. */
export interface DigestTransformStreamOptions extends TransformStreamOptions<AllowSharedBufferSource, Uint8Array> {
  /**
   * Called exactly once with the computed digest when the input ends normally,
   * before the stream closes. The array passed here is an independent copy:
   * mutating it does not affect the value that {@link DigestTransformStream.digest}
   * resolves with. If this callback throws or rejects, the stream errors and
   * `digest` rejects with the same reason.
   */
  onDigest?: (digest: Uint8Array) => void | PromiseLike<void>
}

/**
 * `TransformStream` that passes byte chunks through unchanged while computing
 * an incremental digest (hash or checksum) over them.
 *
 * "Passthrough" guarantees the byte content and order of the input, not object
 * identity: input chunks are normalized with `toUint8Array()`, so e.g. an
 * `ArrayBuffer` or `DataView` chunk comes out as a `Uint8Array`, and chunks
 * backed by a `SharedArrayBuffer` are copied. The hash is updated synchronously
 * before each chunk is enqueued, so downstream mutation of a passed-through
 * chunk cannot change the computed digest.
 *
 * The {@link DigestTransformStream.digest | digest} promise settles as follows:
 * - It resolves with the digest (`Uint8Array`) once the input has ended normally.
 * - It rejects with the same reason when the source or writable side errors.
 * - It rejects with the cancellation reason when the readable side is cancelled;
 *   when the cancellation has no reason (`undefined`), it rejects with an
 *   `Error` created for that purpose instead.
 * - A cancellation that arrives while the final flush is already running does
 *   not override the flush outcome.
 * - It never causes an unhandled promise rejection when nobody awaits it.
 */
export class DigestTransformStream extends TransformStream<AllowSharedBufferSource, Uint8Array> {
  /**
   * Promise for the digest of all bytes that passed through this stream.
   * Resolves once the input has ended normally; see the class documentation
   * for the full settlement rules.
   */
  readonly digest: Promise<Uint8Array>;

  /**
   * Creates a new digest transform stream.
   * @param algorithm Algorithm (e.g. `sha256()`, `crc32()`, `crc32c()`, or a custom
   * {@link DigestAlgorithm}) used to compute the digest.
   * @param options Optional `onDigest` callback and queuing strategies.
   */
  constructor(algorithm: DigestAlgorithm, options: DigestTransformStreamOptions = {}) {
    const hasher = algorithm.create();
    const onDigest = options.onDigest;
    let resolveDigest!: (digest: Uint8Array) => void;
    let rejectDigest!: (reason: unknown) => void;
    const digestPromise = new Promise<Uint8Array>((resolve, reject) => {
      resolveDigest = resolve;
      rejectDigest = reject;
    });
    // Pre-attach a rejection handler so an un-awaited digest never surfaces as
    // an unhandled rejection; awaiting `this.digest` still observes rejections.
    void digestPromise.catch(() => undefined);

    // The Transformer type in the DOM library does not declare the `cancel`
    // callback yet, although the Web Streams standard and Node.js support it;
    // declare it locally so the callback stays type-checked.
    const transformer: Transformer<AllowSharedBufferSource, Uint8Array> & {
      cancel(reason: unknown): void
    } = {
      transform(chunk, controller) {
        try {
          const bytes = toUint8Array(chunk);
          hasher.update(bytes);
          controller.enqueue(bytes);
        }
        catch (error) {
          // transformer.cancel() is not invoked for transform() failures, so
          // the digest promise must be settled here explicitly.
          rejectDigest(error);
          throw error;
        }
      },
      async flush() {
        try {
          const result = hasher.digest();
          if (onDigest !== undefined) {
            await onDigest(result.slice());
          }
          resolveDigest(result);
        }
        catch (error) {
          rejectDigest(error);
          throw error;
        }
      },
      cancel(reason: unknown) {
        rejectDigest(reason === undefined ? new Error("Digest stream was cancelled or aborted without a reason") : reason);
      },
    };

    super(transformer, options.writableStrategy, options.readableStrategy);

    this.digest = digestPromise;
  }
}

/** Shorthand factory for {@link DigestTransformStream}. */
export function digest(
  algorithm: DigestAlgorithm,
  options?: DigestTransformStreamOptions,
): DigestTransformStream {
  return new DigestTransformStream(algorithm, options);
}
