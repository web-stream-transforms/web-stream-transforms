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

Every transform is exported both as a shorthand factory function (`map(...)`, `filter(...)`, etc.) and as a `TransformStream` subclass (`new *TransformStream(...)`), and each shorthand factory returns an instance of its corresponding class, so behavior and `instanceof` checks are identical. The exceptions are partitioning, the multi-input functions, and the terminal functions: `partition(source, predicate, options?)` and `PartitionStream` split one stream into two outputs, so they are not `TransformStream`s (see [Partitioning](#partitioning-two-outputs) below); `zip(sources, options?)` and `concat(sources, options?)` combine several input streams into one output, so they are plain functions with no class form (see [Combining multiple inputs](#combining-multiple-inputs) below); and the terminal functions (`toArray`, `forEach`, `reduce`, `some`, `every`, `find`) consume a source stream and resolve with a value, so they are also plain functions with no class form (see [Terminal functions](#terminal-functions-consume-a-stream) below).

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
- `zip(sources, options?)`: Combines several streams into one stream of tuples, taking one chunk from each input per tuple (see [Combining multiple inputs](#combining-multiple-inputs) below; function form only, because it has several inputs).
- `concat(sources, options?)`: Concatenates several streams into one, emitting every chunk of each input in order (see [Combining multiple inputs](#combining-multiple-inputs) below; function form only, because it has several inputs).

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
await Promise.all([
  piping,
  positives.pipeTo(positivesWritable),
  nonPositives.pipeTo(nonPositivesWritable),
]);
```

Behavior notes:

- **Backpressure**: A write only waits while both outputs are full (each has buffered chunks and is not being read). As long as either output is being consumed, writes proceed and chunks for the slower output are buffered, so consuming one output to completion before starting the other does not deadlock. If the predicate routes (nearly) all chunks to one side, the other side's buffer stays empty, so writes may not block even when neither output is being consumed; `maxBufferedChunks` is the protection in that case.
- **Buffering limit**: Buffered chunks for an output that is not being read are unbounded by default (the same behavior as `ReadableStream.prototype.tee()`). Set `maxBufferedChunks` to cap the chunks held in the partition's own per-output buffer. The cap counts only chunks waiting in that buffer: a chunk delivered against an outstanding pull, and chunks already handed over to the output's own internal queue, do not count. With the default queuing strategies an output can therefore hold up to `maxBufferedChunks + 1` chunks in total (the extra chunk sits in the output's internal queue); a custom readable strategy with a larger high-water mark or smaller `size()` values can raise that extra amount. When a chunk would exceed the cap, the stream errors with a `RangeError` (both outputs and the writable side error with that reason).
- **Cancellation**: Cancelling one output discards the chunks routed to it (the predicate is still evaluated for the remaining output) and the other output runs to normal completion. Cancelling both outputs errors the writable side, which cancels a source connected through `pipeTo()` with the completing cancellation's reason.
- **Errors**: An error from the source or the writable side, or a predicate that throws or rejects, errors both outputs with the same reason. Aborting the writable side errors both outputs even while a write is waiting for the outputs to unblock.
- **Type arguments**: Let the output types be inferred from the predicate where possible. TypeScript does not infer the remaining type arguments when only some are given explicitly, so `new PartitionStream<Chunk>(guard)` does not narrow the outputs; omit the type arguments (annotating the predicate's parameter instead) or use `partition()`, which infers all of them.

### Combining multiple inputs

`zip` and `concat` combine several input streams into one output stream. Both take the sources as a single array (not variadic arguments) plus optional `options.readableStrategy` for the output, lock every source when called (each source must not already be locked), and throw synchronously on invalid arguments (`TypeError` for a non-array `sources`, a non-stream, locked, or duplicated element, or invalid options; `RangeError` for an empty `sources` array or an invalid `readableStrategy.highWaterMark`) before any source is locked or cancelled. At least one source is required, which the types also enforce, so a variable-length array must be typed as a tuple (or cast) to be passed.

```ts
import { concat, zip } from "@web-stream-transforms/helpers";

const pairs = zip([numbers, names]);
// ReadableStream<[number, string]>: [1, "a"], [2, "b"], ...

const sequential = concat([first, second]);
// Every chunk of first, then every chunk of second.
```

- **`zip` (shortest semantics)**: Each pull round starts a read on every input simultaneously and holds at most one chunk per input, so memory use is bounded by the number of inputs plus the output queue. The first input to finish ends the output: the remaining inputs are cancelled with an `undefined` reason and any surplus chunk already read from them is discarded. The first input to error cancels the remaining inputs with that error as the reason and errors the output with the same reason. Each emitted tuple is a newly created mutable array, and its type is inferred from the sources.
- **`concat` (sequential)**: Only the current input is read, one chunk per pull, so output backpressure applies directly to it; empty inputs are skipped. Readers for all sources are acquired up front, so later inputs are locked from the start even though they are not read until every earlier input has finished. When the current input errors, the not-yet-read inputs are cancelled with that error as the reason and the output errors with the same reason.
- **Output cancellation**: Cancelling the output cancels the remaining inputs with the cancellation reason, and the output's cancellation settles only after every input cancellation has settled; a failed input cancellation does not reject it and never replaces the output's determined close or error reason. Input locks are released once each input's pending read and cancellation have settled, which can be after the output has closed or errored; a source whose cancellation never settles keeps its lock.
- **Custom `size()`**: A `readableStrategy.size()` is expected to be a pure function returning a finite non-negative number. It is called twice per chunk (once to validate the result before enqueueing, once by the platform); a throwing or invalid result errors the output with that failure (a `RangeError` for an invalid result) and cancels the inputs with it.
- **Limitation**: Zipping the two outputs of `partition` can deadlock or grow the partition's buffer without bound when chunks are routed unevenly, because `zip` reads at most one chunk per input per tuple and does not start the next round until a tuple is complete, while the faster branch keeps producing. That combination is not guaranteed safe; size `maxBufferedChunks` accordingly if it is used.

### Terminal functions (consume a stream)

The terminal functions are the consuming counterparts of the transforms, mirroring the Iterator helpers terminal methods. Each takes a source stream as its first argument, locks it for the duration (the source must not already be locked), and returns a promise. Callbacks receive the chunk and its zero-based index, may be synchronous or asynchronous, and run sequentially: the next chunk is not read until the previous callback settles. Predicate results are evaluated by truthiness after awaiting.

- `toArray(source, options?)`: Resolves with every chunk in a newly created mutable array (`[]` for an empty stream). Every chunk is retained, so do not use it on large or unbounded streams; set `maxItems` to cap collection. When the (`maxItems` + 1)-th chunk arrives it is not retained, the promise rejects with a `RangeError`, and the source is cancelled with that error as the reason; exactly `maxItems` chunks succeeds.
- `forEach(source, callback, options?)`: Invokes `callback(chunk, index)` for each chunk and resolves with `undefined`.
- `reduce(source, reducer, initialValue, options?)`: Folds chunks into an accumulator with `reducer(accumulator, chunk, index)` and resolves with it. `initialValue` is required, so an empty stream resolves with it unchanged. When `initialValue` does not determine the accumulator type on its own (for example `[]`, which would infer `never[]`), annotate it or give both type arguments explicitly (`reduce<Chunk, Acc>(...)`), as TypeScript has no partial type argument inference.
- `some(source, predicate, options?)`: Resolves with `true` at the first chunk whose predicate result is truthy, cancelling the source; `false` when the stream ends without a match (including an empty stream).
- `every(source, predicate, options?)`: Resolves with `false` at the first chunk whose predicate result is falsy, cancelling the source; `true` when every chunk matches (including an empty stream).
- `find(source, predicate, options?)`: Resolves with the first chunk whose predicate result is truthy, cancelling the source; `undefined` when nothing matches. A synchronous type-guard predicate narrows the resolved chunk type; asynchronous predicates cannot narrow. When the input can contain `undefined`, "not found" and "found `undefined`" resolve with the same value; use `some` to capture the match, or wrap chunks, when the distinction matters.

```ts
import { find, map, reduce, toArray } from "@web-stream-transforms/helpers";

const values = await toArray(source.pipeThrough(map((value: number) => value * 2)), {
  maxItems: 1024,
});
const total = await reduce(numberSource, (acc, value) => acc + value, 0);
const firstString = await find(mixedSource, (value): value is string => typeof value === "string");
// firstString: string | undefined
```

Behavior notes:

- **Early termination and errors**: `some`, `every`, and `find` cancel the source with no reason once their result is determined. A callback that throws or rejects cancels the source with that reason and rejects the returned promise with it; a source error rejects with the original reason without cancelling. Cancellation is started but never awaited, so a source that does not settle its cancellation cannot hang an already-determined result.
- **Cancellation failure**: If cancelling the source fails, the determined result is kept and the failure is reported to `options.onCancelError` (called synchronously, at most once, possibly after the returned promise has settled). Without `onCancelError`, cancellation failures are silently ignored. Errors thrown or rejected by `onCancelError` itself are swallowed.
- **Abort**: `options.signal` aborts consumption: the promise rejects with `signal.reason` and the source is cancelled with that reason, without awaiting cancellation completion. An already-aborted signal rejects without reading any chunk but still cancels the source. Aborting while an asynchronous callback is running rejects immediately; the callback cannot be interrupted, its late result is discarded, and no further chunk is read. The first terminal event to be determined wins when abort, callback failure, and source error race.
- **Validation**: Invalid arguments reject with a `TypeError` (or a `RangeError` for an out-of-range `maxItems`) before any reader is acquired, leaving the source neither locked nor cancelled. Validation runs before the signal is checked, so an invalid argument rejects with the validation error even for an already-aborted signal.
- **Lock release**: The reader lock is always released eventually. When abort interrupts a pending read, release happens after that read settles, so the lock may briefly outlive the rejection.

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
- **Binary buffer ownership**: Node.js `Buffer` inputs and other `ArrayBufferView` subclasses are normalized to plain `Uint8Array` views. `BinaryChunkTransformStream` and `BinarySplitTransformStream` copy emitted/retained slices (and the delimiter) so mutating the original `Buffer` does not affect output, whereas `BinaryTakeTransformStream` and `BinaryDropTransformStream` emit zero-copy `Uint8Array` views over the input buffer. Inputs backed by a `SharedArrayBuffer` are the exception: they are copied on normalization, so later mutation of the shared memory cannot change bytes already consumed.

## See Also

- [WHATWG Streams Standard](https://streams.spec.whatwg.org/) (the `ReadableStream` / `WritableStream` / `TransformStream` primitives this package builds on)
- [TC39 Iterator Helpers proposal](https://github.com/tc39/proposal-iterator-helpers) (Stage 4; the iterator counterpart of this package's transforms and terminal functions)
- [TC39 Joint Iteration proposal](https://github.com/tc39/proposal-joint-iteration) (Stage 4; `Iterator.zip` / `Iterator.zipKeyed`, the iterator counterpart of `zip`)
- [TC39 Iterator Sequencing proposal](https://github.com/tc39/proposal-iterator-sequencing) (Stage 4; `Iterator.concat`, the iterator counterpart of `concat`)
- [MDN — `TransformStream()` constructor](https://developer.mozilla.org/en-US/docs/Web/API/TransformStream/TransformStream) (reference for the underlying `TransformStream` and its transformer callbacks)

## Development

From the repository root:

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
npm run test:smoke
npm run test:examples
```

## License

MIT
