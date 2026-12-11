import type { TransformStreamOptions } from "./types.js";
import { resolveKeySelectorArgs, sameValueZero } from "./validation.js";

export type { TransformStreamOptions } from "./types.js";

/** Options for a distinct-until-changed transform. */
export interface DistinctUntilChangedOptions<Chunk, Key>
  extends TransformStreamOptions<Chunk, Chunk> {
  /** Derives the key compared against the previous chunk's key from a chunk
   * and its zero-based index in the input stream. May be synchronous or
   * asynchronous. When omitted, the chunk itself is used as the key.
   */
  keySelector?: (chunk: Chunk, index: number) => Key | PromiseLike<Key>
}

/** Forwards a chunk only when its key differs from the previous chunk's key,
 * dropping adjacent duplicates. The first chunk is always forwarded. Only
 * the previous key is retained, so memory use is bounded regardless of stream
 * length. Keys are compared with `Set` SameValueZero equality, so object
 * chunks are compared by reference unless a `keySelector` derives a
 * structural key (for example by stringifying the chunk).
 */
export class DistinctUntilChangedTransformStream<Chunk, Key = Chunk>
  extends TransformStream<Chunk, Chunk> {
  /** Creates a distinct-until-changed transform.
   * @param options Optional key selector and queuing strategies.
   */
  constructor(options?: DistinctUntilChangedOptions<Chunk, Key>);
  /** Creates a distinct-until-changed transform.
   * @param keySelector Synchronous or asynchronous function deriving the key
   * compared against the previous chunk's key from a chunk and its zero-based
   * input index.
   * @param options Optional queuing strategies.
   */
  constructor(
    keySelector: (chunk: Chunk, index: number) => Key | PromiseLike<Key>,
    options?: Omit<DistinctUntilChangedOptions<Chunk, Key>, "keySelector">,
  );
  constructor(
    keySelectorOrOptions?:
      | ((chunk: Chunk, index: number) => Key | PromiseLike<Key>)
      | DistinctUntilChangedOptions<Chunk, Key>,
    maybeOptions?: Omit<DistinctUntilChangedOptions<Chunk, Key>, "keySelector">,
  ) {
    const { keySelector, options } = resolveKeySelectorArgs(keySelectorOrOptions, maybeOptions);

    let hasPrevious = false;
    let previousKey: unknown;
    let index = 0;
    super({
      async transform(chunk, controller) {
        const key = keySelector === undefined ? chunk : await keySelector(chunk, index);
        index++;
        const duplicate = hasPrevious && sameValueZero(key, previousKey);
        if (!duplicate) {
          hasPrevious = true;
          previousKey = key;
          controller.enqueue(chunk);
        }
      },
      flush() {
        hasPrevious = false;
        previousKey = undefined;
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link DistinctUntilChangedTransformStream}. */
export function distinctUntilChanged<Chunk, Key = Chunk>(
  options?: DistinctUntilChangedOptions<Chunk, Key>,
): DistinctUntilChangedTransformStream<Chunk, Key>;
/** Shorthand factory for {@link DistinctUntilChangedTransformStream}. */
export function distinctUntilChanged<Chunk, Key>(
  keySelector: (chunk: Chunk, index: number) => Key | PromiseLike<Key>,
  options?: Omit<DistinctUntilChangedOptions<Chunk, Key>, "keySelector">,
): DistinctUntilChangedTransformStream<Chunk, Key>;
export function distinctUntilChanged<Chunk, Key>(
  keySelectorOrOptions?:
    | ((chunk: Chunk, index: number) => Key | PromiseLike<Key>)
    | DistinctUntilChangedOptions<Chunk, Key>,
  maybeOptions?: Omit<DistinctUntilChangedOptions<Chunk, Key>, "keySelector">,
): DistinctUntilChangedTransformStream<Chunk, Key> {
  return new DistinctUntilChangedTransformStream(
    keySelectorOrOptions as (chunk: Chunk, index: number) => Key | PromiseLike<Key>,
    maybeOptions,
  );
}
