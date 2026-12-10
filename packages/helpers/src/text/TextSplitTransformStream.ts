import type { TransformStreamOptions } from "../types.js";

export type { TransformStreamOptions } from "../types.js";

/** Options for `TextSplitTransformStream`. */
export interface TextSplitTransformStreamOptions extends TransformStreamOptions<string, string> {
  /** Whether to include the matched delimiter at the end of each emitted record. Defaults to `false`. */
  includeDelimiter?: boolean
  /**
   * Optional maximum length (in UTF-16 code units) allowed for a single emitted record.
   * Throws a `RangeError` if a record or buffered incomplete record exceeds this limit.
   */
  maxChunkLength?: number
}

/** Splits a text stream into records delimited by a non-empty string, across arbitrary chunk boundaries. */
export class TextSplitTransformStream extends TransformStream<string, string> {
  /** Creates a string delimiter-splitting transform.
   * @param delimiter Non-empty delimiter string used to split records.
   * @param options Delimiter inclusion, maximum record length, and queuing strategies.
   */
  constructor(delimiter: string, options: TextSplitTransformStreamOptions = {}) {
    if (delimiter.length === 0) {
      throw new RangeError("delimiter must not be empty");
    }

    const includeDelimiter = options.includeDelimiter ?? false;
    const maxChunkLength = options.maxChunkLength;
    if (maxChunkLength !== undefined && (!Number.isSafeInteger(maxChunkLength) || maxChunkLength <= 0)) {
      throw new RangeError("maxChunkLength must be a positive safe integer");
    }
    const maxPending = maxChunkLength === undefined
      ? undefined
      : (includeDelimiter ? maxChunkLength : maxChunkLength + delimiter.length - 1);

    let pending = "";

    super({
      transform(chunk, controller) {
        if (chunk.length === 0) {
          return;
        }

        const startSearch = Math.max(0, pending.length - (delimiter.length - 1));
        const text = pending.length === 0 ? chunk : pending + chunk;
        let recordStart = 0;
        let searchFrom = startSearch;

        while (true) {
          const idx = text.indexOf(delimiter, searchFrom);
          if (idx === -1) {
            break;
          }
          const recordEnd = includeDelimiter ? idx + delimiter.length : idx;
          const record = text.slice(recordStart, recordEnd);
          if (maxChunkLength !== undefined && record.length > maxChunkLength) {
            throw new RangeError(`Record length (${record.length}) exceeds maxChunkLength (${maxChunkLength})`);
          }
          controller.enqueue(record);
          recordStart = idx + delimiter.length;
          searchFrom = recordStart;
        }

        pending = recordStart < text.length ? text.slice(recordStart) : "";
        if (maxPending !== undefined && pending.length > maxPending) {
          throw new RangeError(`Buffered record exceeds maxChunkLength (${maxChunkLength})`);
        }
      },
      flush(controller) {
        if (pending.length > 0) {
          if (maxChunkLength !== undefined && pending.length > maxChunkLength) {
            throw new RangeError(`Record length (${pending.length}) exceeds maxChunkLength (${maxChunkLength})`);
          }
          controller.enqueue(pending);
          pending = "";
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link TextSplitTransformStream}. */
export function split(
  delimiter: string,
  options?: TextSplitTransformStreamOptions,
): TextSplitTransformStream {
  return new TextSplitTransformStream(delimiter, options);
}
