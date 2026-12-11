import type { TransformStreamOptions } from "./types.js";
import { assertPositiveSafeInteger, resolveKeySelectorArgs } from "./validation.js";

export type { TransformStreamOptions } from "./types.js";

/** Options for a unique (duplicate-removing) transform. */
export interface UniqueOptions<Chunk, Key> extends TransformStreamOptions<Chunk, Chunk> {
  /** Derives the key used to detect duplicates from a chunk and its zero-based
   * index in the input stream. May be synchronous or asynchronous. When
   * omitted, the chunk itself is used as the key.
   */
  keySelector?: (chunk: Chunk, index: number) => Key | PromiseLike<Key>
  /** Maximum number of distinct keys tracked at once. When a chunk with a
   * previously unseen key arrives while this many keys are already tracked,
   * the chunk is not forwarded, its key is not tracked, and the stream errors
   * with a `RangeError`. Chunks whose key was already seen are dropped
   * silently even after the limit is reached. Keys are never evicted.
   * Defaults to `undefined`, meaning tracked keys are not limited; note that
   * the tracked set then grows monotonically with the number of distinct
   * keys, which is a structural memory risk on long-lived or
   * high-cardinality streams. Set this limit, or use
   * `DistinctUntilChangedTransformStream` (which only remembers the previous
   * key), for such streams. Must be a positive safe integer when specified.
   */
  maxTrackedKeys?: number
}

/** Forwards only the first chunk for each distinct key, dropping later
 * duplicates. Keys are compared with `Set` SameValueZero equality, so object
 * chunks are compared by reference unless a `keySelector` derives a
 * structural key (for example by stringifying the chunk).
 *
 * Tracked keys are retained for the life of the stream and are never
 * evicted: without `maxTrackedKeys`, memory use grows with the number of
 * distinct keys seen. See {@link UniqueOptions.maxTrackedKeys}.
 */
export class UniqueTransformStream<Chunk, Key = Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a unique transform.
   * @param options Optional key selector, tracked-key limit, and queuing strategies.
   */
  constructor(options?: UniqueOptions<Chunk, Key>);
  /** Creates a unique transform.
   * @param keySelector Synchronous or asynchronous function deriving the key
   * used to detect duplicates from a chunk and its zero-based input index.
   * @param options Optional tracked-key limit and queuing strategies.
   */
  constructor(
    keySelector: (chunk: Chunk, index: number) => Key | PromiseLike<Key>,
    options?: Omit<UniqueOptions<Chunk, Key>, "keySelector">,
  );
  constructor(
    keySelectorOrOptions?:
      | ((chunk: Chunk, index: number) => Key | PromiseLike<Key>)
      | UniqueOptions<Chunk, Key>,
    maybeOptions?: Omit<UniqueOptions<Chunk, Key>, "keySelector">,
  ) {
    const { keySelector, options } = resolveKeySelectorArgs(keySelectorOrOptions, maybeOptions);
    const maxTrackedKeys = options.maxTrackedKeys;
    if (maxTrackedKeys !== undefined) {
      assertPositiveSafeInteger("maxTrackedKeys", maxTrackedKeys);
    }

    const seen = new Set<unknown>();
    let index = 0;
    super({
      async transform(chunk, controller) {
        const key = keySelector === undefined ? chunk : await keySelector(chunk, index);
        index++;
        const isNewKey = !seen.has(key);
        if (isNewKey && maxTrackedKeys !== undefined && seen.size >= maxTrackedKeys) {
          throw new RangeError(
            `UniqueTransformStream tracked keys exceeded maxTrackedKeys (${maxTrackedKeys})`,
          );
        }
        if (isNewKey) {
          seen.add(key);
          controller.enqueue(chunk);
        }
      },
      flush() {
        seen.clear();
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link UniqueTransformStream}. */
export function unique<Chunk, Key = Chunk>(
  options?: UniqueOptions<Chunk, Key>,
): UniqueTransformStream<Chunk, Key>;
/** Shorthand factory for {@link UniqueTransformStream}. */
export function unique<Chunk, Key>(
  keySelector: (chunk: Chunk, index: number) => Key | PromiseLike<Key>,
  options?: Omit<UniqueOptions<Chunk, Key>, "keySelector">,
): UniqueTransformStream<Chunk, Key>;
export function unique<Chunk, Key>(
  keySelectorOrOptions?:
    | ((chunk: Chunk, index: number) => Key | PromiseLike<Key>)
    | UniqueOptions<Chunk, Key>,
  maybeOptions?: Omit<UniqueOptions<Chunk, Key>, "keySelector">,
): UniqueTransformStream<Chunk, Key> {
  return new UniqueTransformStream(
    keySelectorOrOptions as (chunk: Chunk, index: number) => Key | PromiseLike<Key>,
    maybeOptions,
  );
}
