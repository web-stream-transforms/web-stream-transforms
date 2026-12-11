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

Every transform is exported both as a shorthand factory function (`map(...)`, `filter(...)`, etc.) and as a `TransformStream` subclass (`new *TransformStream(...)`), and each shorthand factory returns an instance of its corresponding class, so behavior and `instanceof` checks are identical. The one exception is partitioning: `partition(source, predicate, options?)` and `PartitionStream` split one stream into two outputs, so they are not `TransformStream`s (see [Partitioning](#partitioning-two-outputs) below).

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

Use the `*TransformStream` classes directly when you prefer standard Web Streams constructor style, want to subclass a transform, or need explicit `instanceof` checks (custom queuing strategies can be passed to either form via `options`):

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

All callback-based transforms (`Map`, `Filter`, `FlatMap`, `Tap`, `Scan`, `TakeWhile`, `DropWhile`, and the `keySelector` of `Unique` / `DistinctUntilChanged`) accept both synchronous and asynchronous (`PromiseLike`) callbacks. The `keySelector` receives the chunk and its zero-based index in the input stream.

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
- `UniqueTransformStream` / `unique(options?)` or `unique(keySelector, options?)`: Forwards only the first chunk for each distinct key, dropping later duplicates. Keys default to the chunk itself and are compared with `Set` SameValueZero equality, so object chunks compare by reference unless `keySelector` derives a structural key. Tracked keys are retained for the life of the stream and never evicted: without a limit, memory grows with the number of distinct keys, which is a structural risk on long-lived or high-cardinality streams. Set `maxTrackedKeys` to cap the tracked set (a chunk with a previously unseen key beyond the cap errors the stream with a `RangeError`; already-seen keys keep being dropped silently), or use `distinctUntilChanged` when only adjacent duplicates matter.
- `DistinctUntilChangedTransformStream` / `distinctUntilChanged(options?)` or `distinctUntilChanged(keySelector, options?)`: Forwards a chunk only when its key differs from the previous chunk's key, dropping adjacent duplicates. The first chunk is always forwarded, and only the previous key is retained, so memory use is bounded. Keys use the same SameValueZero comparison as `unique` (object chunks compare by reference unless `keySelector` derives a structural key).
- `SlidingWindowTransformStream` / `slidingWindow(size, options?)`: Emits arrays of the most recent `size` chunks, like `chunk(size)` but with overlapping windows. Windows start at input indexes `0, step, 2 * step, ...` (`step` defaults to `1`); a `step` larger than `size` skips the chunks between windows. Only full windows are emitted, so a trailing partial window produces no output. Each emitted array is newly created, but its elements are the original chunk references.
- `PartitionStream` / `partition(source, predicate, options?)`: Splits one stream into two output streams by a predicate (see [Partitioning](#partitioning-two-outputs) below; unlike the other entries this is not a `TransformStream`, because it has two outputs).

### Partitioning (two outputs)

`partition` routes each chunk of a source stream to one of two output streams. The predicate receives the chunk and its zero-based index, may be synchronous or asynchronous, and is evaluated exactly once per chunk (unlike `tee()` combined with two `filter()` transforms, which would evaluate a predicate twice). With a synchronous type-guard predicate, the matched output is narrowed to the guarded type and the unmatched output to the remaining type.

```ts
import { partition, PartitionStream } from "@web-stream-transforms/helpers";

const [evens, odds] = partition(source, (value) => value % 2 === 0);

const isString = (value: string | number): value is string => typeof value === "string";
const [strings, numbers] = partition(mixedSource, isString);
// strings: ReadableStream<string>, numbers: ReadableStream<number>

// Class form: pipe a source into the writable side yourself.
const stream = new PartitionStream((value: number) => value > 0, {
  maxBufferedChunks: 1024,
});
const piping = classSource.pipeTo(stream.writable);
const positives = stream.matched;
const nonPositives = stream.unmatched;
// Consume both outputs concurrently, then await `piping` as well: leaving it
// un-awaited can hide errors as unhandled rejections, while awaiting it
// before consuming the outputs can deadlock on backpressure.
```

Behavior notes:

- **Backpressure**: A write only waits while both outputs are full (each has buffered chunks and is not being read). As long as either output is being consumed, writes proceed and chunks for the slower output are buffered, so consuming one output to completion before starting the other does not deadlock. If the predicate routes (nearly) all chunks to one side, the other side's buffer stays empty, so writes may not block even when neither output is being consumed; `maxBufferedChunks` is the protection in that case.
- **Buffering limit**: Buffered chunks for an output that is not being read are unbounded by default (the same behavior as `ReadableStream.prototype.tee()`). Set `maxBufferedChunks` to cap the chunks held in the partition's own per-output buffer. The cap counts only chunks waiting in that buffer: a chunk delivered against an outstanding pull, and chunks already handed over to the output's own internal queue, do not count. With the default queuing strategies an output can therefore hold up to `maxBufferedChunks + 1` chunks in total (the extra chunk sits in the output's internal queue); a custom readable strategy with a larger high-water mark or smaller `size()` values can raise that extra amount. When a chunk would exceed the cap, the stream errors with a `RangeError` (both outputs and the writable side error with that reason).
- **Cancellation**: Cancelling one output discards the chunks routed to it (the predicate is still evaluated for the remaining output) and the other output runs to normal completion. Cancelling both outputs errors the writable side, which cancels a source connected through `pipeTo()` with the completing cancellation's reason.
- **Errors**: An error from the source or the writable side, or a predicate that throws or rejects, errors both outputs with the same reason. Aborting the writable side errors both outputs even while a write is waiting for the outputs to unblock.
- **Type arguments**: Let the output types be inferred from the predicate where possible. TypeScript does not infer the remaining type arguments when only some are given explicitly, so `new PartitionStream<Chunk>(guard)` does not narrow the outputs; omit the type arguments (annotating the predicate's parameter instead) or use `partition()`, which infers all of them.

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
- **Partition buffering**: `PartitionStream` buffers chunks for an output that is not being read; `maxBufferedChunks` bounds that per-output buffer (see [Partitioning](#partitioning-two-outputs)).
- **Binary buffer ownership**: Node.js `Buffer` inputs and other `ArrayBufferView` subclasses are normalized to plain `Uint8Array` views. `BinaryChunkTransformStream` and `BinarySplitTransformStream` copy emitted/retained slices (and the delimiter) so mutating the original `Buffer` does not affect output, whereas `BinaryTakeTransformStream` and `BinaryDropTransformStream` emit zero-copy `Uint8Array` views over the input buffer.

## Development

From the repository root:

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
npm run test:smoke
```

## License

MIT
