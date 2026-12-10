# @web-stream-transforms/helpers

Composable, type-safe `TransformStream` helpers for the Web Streams API, covering generic stream transforms, binary byte-stream transforms (`./binary`), and text stream transforms (`./text`).

## Requirements

- **Runtime**: Any JavaScript runtime with the Web Streams API (`TransformStream`, `ReadableStream`, `WritableStream`).
- **Node.js**: Node.js 24 or newer is declared in `engines` for package tooling and native CommonJS `require()` support for ESM packages.

## Install

```sh
npm install @web-stream-transforms/helpers
```

## Usage

Every transform is exported both as a shorthand factory function (`map(...)`, `filter(...)`, etc.) and as a `TransformStream` subclass (`new *TransformStream(...)`). Each shorthand factory returns an instance of its corresponding class, so behavior and `instanceof` checks are identical.

### Shorthand Factories

Recommended for concise `.pipeThrough()` pipelines:

```ts
import {
  chunk,
  filter,
  flatMap,
  map,
  take,
} from "@web-stream-transforms/helpers";
import * as binary from "@web-stream-transforms/helpers/binary";
import * as text from "@web-stream-transforms/helpers/text";

const result = source
  .pipeThrough(filter((value: number) => value > 0))
  .pipeThrough(map((value) => value * 2))
  .pipeThrough(flatMap((value) => [value, value + 1]))
  .pipeThrough(take(10))
  .pipeThrough(chunk(4));

const lines = response.body!
  .pipeThrough(new TextDecoderStream())
  .pipeThrough(text.line({ maxLineLength: 64 * 1024 }))
  .pipeThrough(text.join("\n", { trailingSeparator: true }));

const frames = byteStream
  .pipeThrough(binary.chunk(1024))
  .pipeThrough(binary.split(new Uint8Array([0x0d, 0x0a])));
```

### Class API

Use the `*TransformStream` classes directly when you prefer standard Web Streams constructor style, want to subclass a transform, or need explicit `instanceof` checks or custom queuing strategies:

```ts
import {
  ChunkTransformStream,
  FilterTransformStream,
  FlatMapTransformStream,
  MapTransformStream,
  TakeTransformStream,
} from "@web-stream-transforms/helpers";
import {
  BinaryChunkTransformStream,
  BinarySplitTransformStream,
} from "@web-stream-transforms/helpers/binary";
import {
  TextJoinTransformStream,
  TextLineTransformStream,
} from "@web-stream-transforms/helpers/text";

const result = source
  .pipeThrough(new FilterTransformStream((value: number) => value > 0))
  .pipeThrough(new MapTransformStream((value) => value * 2))
  .pipeThrough(new FlatMapTransformStream((value) => [value, value + 1]))
  .pipeThrough(new TakeTransformStream(10))
  .pipeThrough(
    new ChunkTransformStream(4, {
      flushRemainder: true,
      readableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
    }),
  );

const lines = response.body!
  .pipeThrough(new TextDecoderStream())
  .pipeThrough(new TextLineTransformStream({ maxLineLength: 64 * 1024 }))
  .pipeThrough(new TextJoinTransformStream("\n", { trailingSeparator: true }));

const frames = byteStream
  .pipeThrough(new BinaryChunkTransformStream(1024))
  .pipeThrough(new BinarySplitTransformStream(new Uint8Array([0x0d, 0x0a])));
```

Binary and text transforms are provided as dedicated subpath exports so the root entry point stays strictly generic:

- `@web-stream-transforms/helpers` — generic `<T>` transforms
- `@web-stream-transforms/helpers/binary` — binary byte-stream transforms
- `@web-stream-transforms/helpers/text` — text stream transforms

## Transforms

### Generic (`@web-stream-transforms/helpers`)

All callback-based transforms (`Map`, `Filter`, `FlatMap`, `Tap`, `Scan`, `TakeWhile`, `DropWhile`) accept both synchronous and asynchronous (`PromiseLike`) callbacks.

- `MapTransformStream` / `map(mapper, options?)`: Maps each chunk to one chunk.
- `FilterTransformStream` / `filter(predicate, options?)`: Forwards chunks matching a predicate.
- `TakeTransformStream` / `take(count, options?)`: Forwards at most `count` chunks, then terminates the transform.
- `TakeWhileTransformStream` / `takeWhile(predicate, options?)`: Forwards chunks while `predicate` returns `true`, then terminates the transform.
- `DropTransformStream` / `drop(count, options?)`: Skips the first `count` chunks.
- `DropWhileTransformStream` / `dropWhile(predicate, options?)`: Skips leading chunks while `predicate` returns `true`, then forwards the first non-matching chunk and all subsequent chunks.
- `FlatMapTransformStream` / `flatMap(mapper, options?)`: Maps each chunk to a synchronous or asynchronous iterable of chunks.
- `ScanTransformStream` / `scan(reducer, initialValue, options?)`: Accumulates state across chunks and emits each updated accumulator.
- `TapTransformStream` / `tap(observer, options?)`: Invokes a side-effect observer for each chunk and forwards the chunk unchanged.
- `ChunkTransformStream` / `chunk(size, options?)`: Groups input chunks into arrays of `size`. Emits the final partial array by default (`flushRemainder: true`); set `flushRemainder: false` to discard it.

### Binary (`@web-stream-transforms/helpers/binary`)

All binary transforms accept any `AllowSharedBufferSource` (`Uint8Array`, `ArrayBufferView`, `ArrayBuffer`, `SharedArrayBuffer`) and emit `Uint8Array` chunks.

- `BinaryChunkTransformStream` / `chunk(byteLength, options?)`: Re-chunks input bytes into `Uint8Array` chunks of `byteLength` bytes (`flushRemainder?: boolean`, default `true`).
- `BinaryTakeTransformStream` / `take(byteLength, options?)`: Forwards at most `byteLength` bytes across arbitrary chunk boundaries, then terminates the transform.
- `BinaryDropTransformStream` / `drop(byteLength, options?)`: Skips the first `byteLength` bytes across arbitrary chunk boundaries, then forwards the remaining bytes.
- `BinarySplitTransformStream` / `split(delimiter, options?)`: Splits a binary stream on a non-empty `delimiter` byte sequence across chunk boundaries (`includeDelimiter?: boolean`, `maxChunkByteLength?: number`).

### Text (`@web-stream-transforms/helpers/text`)

- `TextLineTransformStream` / `line(options?)`: Splits a string stream into lines delimited by `\n` or `\r\n` across chunk boundaries (`includeLineEnding?: boolean`, `maxLineLength?: number`).
- `TextSplitTransformStream` / `split(delimiter, options?)`: Splits a string stream on a non-empty `delimiter` string across chunk boundaries (`includeDelimiter?: boolean`, `maxChunkLength?: number`).
- `TextJoinTransformStream` / `join(separator, options?)`: Inserts `separator` between adjacent chunks in O(1) memory (`trailingSeparator?: boolean`, default `false`).

## Stream Behavior Notes

- **Termination (`Take*`)**: `TakeTransformStream`, `TakeWhileTransformStream`, and `BinaryTakeTransformStream` call `controller.terminate()` once the stopping condition is reached (or immediately in `start()` when `count`/`byteLength === 0`). When composed with `pipeThrough()`, this cancels the upstream readable stream.
- **Backpressure**: `FlatMapTransformStream`, `BinaryChunkTransformStream`, `BinarySplitTransformStream`, `TextLineTransformStream`, and `TextSplitTransformStream` enqueue all output chunks produced from a single input chunk before pulling the next input chunk. Backpressure applies between input chunks rather than per emitted item/record.
- **Trailing delimiters**: `BinarySplitTransformStream`, `TextLineTransformStream`, and `TextSplitTransformStream` treat a trailing delimiter as terminating the final record rather than emitting an extra empty trailing record (e.g., `"a,b,"` split by `","` yields `["a", "b"]`).
- **Length limits**: `maxChunkByteLength`, `maxLineLength`, and `maxChunkLength` bound each emitted/buffered record (measured in bytes for binary and UTF-16 code units for text), rather than capping temporary allocations from a single oversized input chunk.
- **Binary buffer ownership**: Node.js `Buffer` inputs and other `ArrayBufferView` subclasses are normalized to plain `Uint8Array` views. `BinaryChunkTransformStream` and `BinarySplitTransformStream` copy emitted/retained slices (and the delimiter) so mutating the original `Buffer` does not affect output, whereas `BinaryTakeTransformStream` and `BinaryDropTransformStream` emit zero-copy `Uint8Array` views over the input buffer.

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
