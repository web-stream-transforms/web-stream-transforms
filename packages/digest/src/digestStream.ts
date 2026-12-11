import type { DigestAlgorithm } from "./types.js";
import { toUint8Array } from "./utils.js";

/** Options for {@link digestStream}. */
export interface DigestStreamOptions {
  /**
   * Aborts consumption: the source is cancelled and the returned promise
   * rejects with `signal.reason`, following standard `pipeTo` semantics.
   */
  signal?: AbortSignal
}

/**
 * Consumes a byte stream to its end and resolves with its digest, for
 * cases where the bytes themselves are not needed downstream. This is the
 * sink-shaped counterpart of the helpers terminal functions, with the same
 * `{ signal }` option shape.
 *
 * Unlike the helpers terminal functions there is no `onCancelError`
 * option: `digestStream` has no early termination, so no determined result
 * can be overturned by a cancellation failure. Abort and error handling
 * follow standard `pipeTo` semantics instead: `pipeTo` waits for
 * `source.cancel()` to settle (a source that never settles can hang), and
 * if that cancellation rejects, the promise rejects with the cancellation
 * failure in place of the original abort reason or chunk `TypeError`.
 *
 * Invalid arguments reject with `TypeError` (rather than throwing
 * synchronously), before the source is locked or cancelled: a `source`
 * without a `pipeTo` method, an `algorithm` without a `create` method, or
 * a non-object `options` are rejected by validation here, and an invalid
 * `options.signal` is rejected by the standard `pipeTo` WebIDL brand
 * check (unlike the structural check used by the helpers terminal
 * functions). Validation runs before the signal is consulted, so an
 * already-aborted signal does not mask an invalid argument. On a
 * validation or `algorithm.create()` failure the source remains with the
 * caller, neither locked nor cancelled.
 */
export async function digestStream(
  source: ReadableStream<AllowSharedBufferSource>,
  algorithm: DigestAlgorithm,
  options: DigestStreamOptions = {},
): Promise<Uint8Array> {
  if (typeof source !== "object" || source === null
    || typeof (source as { pipeTo?: unknown }).pipeTo !== "function") {
    throw new TypeError("Expected source to be a ReadableStream");
  }
  if (typeof algorithm !== "object" || algorithm === null
    || typeof (algorithm as { create?: unknown }).create !== "function") {
    throw new TypeError("Expected algorithm to be an object with a create() method");
  }
  if (typeof options !== "object" || options === null) {
    throw new TypeError("Expected options to be an object");
  }
  const signal = options.signal;
  const hasher = algorithm.create();
  const sink = new WritableStream<AllowSharedBufferSource>({
    write(chunk) {
      hasher.update(toUint8Array(chunk));
    },
  });
  await source.pipeTo(sink, signal === undefined ? {} : { signal });
  return hasher.digest();
}
