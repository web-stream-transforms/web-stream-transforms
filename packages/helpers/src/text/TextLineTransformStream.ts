import type { TransformStreamOptions } from "../types.js";

export type { TransformStreamOptions } from "../types.js";

/** Options for `TextLineTransformStream`. */
export interface TextLineTransformStreamOptions extends TransformStreamOptions<string, string> {
  /** Whether to retain the matched line ending (`\n` or `\r\n`) at the end of each emitted line. Defaults to `false`. */
  includeLineEnding?: boolean
  /**
   * Optional maximum length (in UTF-16 code units) allowed for a single emitted line.
   * Throws a `RangeError` if a line or buffered incomplete line exceeds this limit.
   */
  maxLineLength?: number
}

/** Splits a text stream into lines delimited by `\n` or `\r\n`, across arbitrary chunk boundaries. */
export class TextLineTransformStream extends TransformStream<string, string> {
  /** Creates a line-splitting transform.
   * @param options Line-ending retention, maximum line length, and queuing strategies.
   */
  constructor(options: TextLineTransformStreamOptions = {}) {
    const includeLineEnding = options.includeLineEnding ?? false;
    const maxLineLength = options.maxLineLength;
    if (maxLineLength !== undefined && (!Number.isSafeInteger(maxLineLength) || maxLineLength <= 0)) {
      throw new RangeError("maxLineLength must be a positive safe integer");
    }
    const maxPending = maxLineLength === undefined
      ? undefined
      : (includeLineEnding ? maxLineLength : maxLineLength + 1);

    let pending = "";

    super({
      transform(chunk, controller) {
        if (chunk.length === 0) {
          return;
        }

        const text = pending.length === 0 ? chunk : pending + chunk;
        let lineStart = 0;
        let searchFrom = pending.length;

        while (true) {
          const lfIndex = text.indexOf("\n", searchFrom);
          if (lfIndex === -1) {
            break;
          }
          const isCRLF = lfIndex > lineStart && text.charCodeAt(lfIndex - 1) === 0x0d;
          const lineEnd = includeLineEnding ? lfIndex + 1 : (isCRLF ? lfIndex - 1 : lfIndex);
          const line = text.slice(lineStart, lineEnd);
          if (maxLineLength !== undefined && line.length > maxLineLength) {
            throw new RangeError(`Line length (${line.length}) exceeds maxLineLength (${maxLineLength})`);
          }
          controller.enqueue(line);
          lineStart = lfIndex + 1;
          searchFrom = lineStart;
        }

        pending = lineStart < text.length ? text.slice(lineStart) : "";
        if (maxPending !== undefined && pending.length > maxPending) {
          throw new RangeError(`Buffered line exceeds maxLineLength (${maxLineLength})`);
        }
      },
      flush(controller) {
        if (pending.length > 0) {
          if (maxLineLength !== undefined && pending.length > maxLineLength) {
            throw new RangeError(`Line length (${pending.length}) exceeds maxLineLength (${maxLineLength})`);
          }
          controller.enqueue(pending);
          pending = "";
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link TextLineTransformStream}. */
export function line(options?: TextLineTransformStreamOptions): TextLineTransformStream {
  return new TextLineTransformStream(options);
}
