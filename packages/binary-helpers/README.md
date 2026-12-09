# @web-stream-transforms/binary-helpers

Binary `TransformStream` helpers for the Web Streams API: fixed-byte-length re-chunking, byte-level slicing (`take` / `drop`), and delimiter-based binary record splitting.

## Requirements

- **Runtime**: Any JavaScript runtime with the Web Streams API (`TransformStream`, `ReadableStream`, `WritableStream`).
- **Node.js**: Node.js 24 or newer is declared in `engines` for package tooling and native CommonJS `require()` support for ESM packages.

## Install

```sh
npm install @web-stream-transforms/binary-helpers
```

## Usage

```ts
import {
  BinaryChunkTransformStream,
  BinaryDropTransformStream,
  BinarySplitTransformStream,
  BinaryTakeTransformStream,
} from "@web-stream-transforms/binary-helpers";

// Re-chunk an arbitrary byte stream into 1024-byte blocks
const fixedBlocks = byteStream.pipeThrough(
  new BinaryChunkTransformStream(1024),
);

// Skip a 16-byte header, read the next 256 bytes, and split by CRLF
const records = byteStream
  .pipeThrough(new BinaryDropTransformStream(16))
  .pipeThrough(new BinaryTakeTransformStream(256))
  .pipeThrough(new BinarySplitTransformStream(new Uint8Array([0x0d, 0x0a]), {
    maxChunkByteLength: 64 * 1024,
  }));
```

## Transforms

All transforms accept any `AllowSharedBufferSource` (`Uint8Array`, `ArrayBufferView`, `ArrayBuffer`, `SharedArrayBuffer`) and emit `Uint8Array` chunks.

- `BinaryChunkTransformStream(byteLength, options?)`: Re-chunks input bytes into `Uint8Array` chunks of `byteLength` bytes. Emits any trailing partial chunk on `flush()` by default (`flushRemainder: true`), or discards it when `flushRemainder: false`.
- `BinaryTakeTransformStream(byteLength, options?)`: Forwards at most `byteLength` bytes across arbitrary chunk boundaries, then calls `controller.terminate()`.
- `BinaryDropTransformStream(byteLength, options?)`: Skips the first `byteLength` bytes across arbitrary chunk boundaries, then forwards the remaining bytes.
- `BinarySplitTransformStream(delimiter, options?)`: Splits a binary stream on a non-empty `delimiter` byte sequence, even when the delimiter spans input chunk boundaries. Supports `includeDelimiter?: boolean` (default `false`) and `maxChunkByteLength?: number` (throws `RangeError` if exceeded).

## Stream Behavior Notes

- **Backpressure**: Both `BinaryChunkTransformStream` and `BinarySplitTransformStream` enqueue all complete output chunks produced from a single input chunk before pulling the next input chunk. Backpressure applies between input chunks rather than per emitted output chunk.
- **Buffering in `BinarySplitTransformStream`**: Incomplete records are buffered and concatenated across chunks until the delimiter arrives. A trailing delimiter terminates the final record without emitting an extra empty trailing chunk. For untrusted or large streams, set `maxChunkByteLength` to bound each emitted/buffered record (note that it does not cap temporary allocations from an oversized single input chunk or the combined size of multiple records enqueued from one input chunk).
- **Buffer ownership & views**: Node.js `Buffer` inputs and other `ArrayBufferView` subclasses are normalized to plain `Uint8Array` views. `BinaryChunkTransformStream` and `BinarySplitTransformStream` copy emitted/retained slices (and the delimiter) so mutating the original input `Buffer` does not affect output, whereas `BinaryTakeTransformStream` and `BinaryDropTransformStream` emit zero-copy `Uint8Array` views over the input buffer.

## Development

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
```

## License

MIT
