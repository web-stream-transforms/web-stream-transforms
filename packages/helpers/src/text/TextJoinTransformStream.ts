import type { TransformStreamOptions } from "../types.js";

export type { TransformStreamOptions } from "../types.js";

/** Options for `TextJoinTransformStream`. */
export interface TextJoinTransformStreamOptions extends TransformStreamOptions<string, string> {
  /**
   * Whether to append `separator` to every chunk (including the last) instead of inserting it
   * only between adjacent chunks. Defaults to `false`.
   */
  trailingSeparator?: boolean
}

/**
 * Inserts a separator string between streamed text chunks in O(1) memory.
 *
 * By default (`trailingSeparator: false`), the first chunk is emitted as-is and each subsequent
 * chunk is prefixed with `separator`. With `trailingSeparator: true`, each chunk is emitted with
 * `separator` appended.
 */
export class TextJoinTransformStream extends TransformStream<string, string> {
  /** Creates a streaming text join transform.
   * @param separator Separator string inserted between chunks (or appended to each chunk).
   * @param options Trailing-separator option and queuing strategies.
   */
  constructor(separator: string, options: TextJoinTransformStreamOptions = {}) {
    const trailingSeparator = options.trailingSeparator ?? false;
    let seenFirst = false;

    super({
      transform(chunk, controller) {
        if (trailingSeparator) {
          controller.enqueue(chunk + separator);
        }
        else if (!seenFirst) {
          seenFirst = true;
          controller.enqueue(chunk);
        }
        else {
          controller.enqueue(separator + chunk);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link TextJoinTransformStream}. */
export function join(
  separator: string,
  options?: TextJoinTransformStreamOptions,
): TextJoinTransformStream {
  return new TextJoinTransformStream(separator, options);
}
