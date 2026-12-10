import type { TransformStreamOptions } from "../types.js";
import { EMPTY_BYTES, toUint8Array } from "./utils.js";

export type { TransformStreamOptions } from "../types.js";

/** Options for `BinarySplitTransformStream`. */
export interface BinarySplitTransformStreamOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStreamOptions<Input, Uint8Array> {
  /** Whether to include the matched delimiter bytes at the end of each emitted record. Defaults to `false`. */
  includeDelimiter?: boolean
  /**
   * Optional maximum byte length allowed for a single emitted record.
   * Throws a `RangeError` if a record (or buffered incomplete record) exceeds this limit.
   */
  maxChunkByteLength?: number
}

function findDelimiter(buffer: Uint8Array, delimiter: Uint8Array, startIndex: number): number {
  const firstByte = delimiter[0]!;
  const lastPossible = buffer.byteLength - delimiter.byteLength;
  let pos = startIndex;

  while (pos <= lastPossible) {
    const idx = buffer.indexOf(firstByte, pos);
    if (idx === -1 || idx > lastPossible) {
      return -1;
    }
    let matched = true;
    for (let j = 1; j < delimiter.byteLength; j += 1) {
      if (buffer[idx + j] !== delimiter[j]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return idx;
    }
    pos = idx + 1;
  }

  return -1;
}

/** Splits a binary stream into `Uint8Array` records delimited by a byte sequence. */
export class BinarySplitTransformStream<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStream<Input, Uint8Array> {
  /** Creates a binary delimiter-splitting transform.
   * @param delimiter Non-empty byte sequence used to split records.
   * @param options Delimiter inclusion, maximum record byte length, and queuing strategies.
   */
  constructor(
    delimiter: AllowSharedBufferSource,
    options: BinarySplitTransformStreamOptions<Input> = {},
  ) {
    const delim = toUint8Array(delimiter).slice();
    if (delim.byteLength === 0) {
      throw new RangeError("delimiter must not be empty");
    }

    const includeDelimiter = options.includeDelimiter ?? false;
    const maxChunkByteLength = options.maxChunkByteLength;
    if (maxChunkByteLength !== undefined && (!Number.isSafeInteger(maxChunkByteLength) || maxChunkByteLength <= 0)) {
      throw new RangeError("maxChunkByteLength must be a positive safe integer");
    }
    const maxPending = maxChunkByteLength === undefined
      ? undefined
      : (includeDelimiter ? maxChunkByteLength : maxChunkByteLength + delim.byteLength - 1);

    let pending: Uint8Array = EMPTY_BYTES;

    super({
      transform(chunk, controller) {
        const bytes = toUint8Array(chunk);
        if (bytes.byteLength === 0) {
          return;
        }

        const startSearch = Math.max(0, pending.byteLength - (delim.byteLength - 1));
        let combined: Uint8Array;
        if (pending.byteLength === 0) {
          combined = bytes;
        }
        else {
          combined = new Uint8Array(pending.byteLength + bytes.byteLength);
          combined.set(pending, 0);
          combined.set(bytes, pending.byteLength);
        }

        let recordStart = 0;
        let searchFrom = startSearch;
        while (true) {
          const idx = findDelimiter(combined, delim, searchFrom);
          if (idx === -1) {
            break;
          }
          const recordEnd = includeDelimiter ? idx + delim.byteLength : idx;
          const record = combined.slice(recordStart, recordEnd);
          if (maxChunkByteLength !== undefined && record.byteLength > maxChunkByteLength) {
            throw new RangeError(`Record byte length (${record.byteLength}) exceeds maxChunkByteLength (${maxChunkByteLength})`);
          }
          controller.enqueue(record);
          recordStart = idx + delim.byteLength;
          searchFrom = recordStart;
        }

        if (recordStart < combined.byteLength) {
          pending = combined.slice(recordStart);
          if (maxPending !== undefined && pending.byteLength > maxPending) {
            throw new RangeError(`Buffered record exceeds maxChunkByteLength (${maxChunkByteLength})`);
          }
        }
        else {
          pending = EMPTY_BYTES;
        }
      },
      flush(controller) {
        if (pending.byteLength > 0) {
          if (maxChunkByteLength !== undefined && pending.byteLength > maxChunkByteLength) {
            throw new RangeError(`Record byte length (${pending.byteLength}) exceeds maxChunkByteLength (${maxChunkByteLength})`);
          }
          controller.enqueue(pending);
          pending = EMPTY_BYTES;
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link BinarySplitTransformStream}. */
export function split<Input extends AllowSharedBufferSource = Uint8Array>(
  delimiter: AllowSharedBufferSource,
  options?: BinarySplitTransformStreamOptions<Input>,
): BinarySplitTransformStream<Input> {
  return new BinarySplitTransformStream(delimiter, options);
}
