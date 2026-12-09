# @web-stream-transforms/helpers

A small set of type-safe `TransformStream` classes for the Web Streams API. The transforms work with any chunk type and compose with `pipeThrough()`.

## Requirements

- **Runtime**: Any JavaScript runtime with the Web Streams API (`TransformStream`, `ReadableStream`, `WritableStream`).
- **Node.js**: Node.js 24 or newer is declared in `engines` for package tooling and native CommonJS `require()` support for ESM packages.

## Install

```sh
npm install @web-stream-transforms/helpers
```

## Usage

```ts
import {
  ChunkTransformStream,
  FilterTransformStream,
  FlatMapTransformStream,
  MapTransformStream,
  TakeTransformStream,
} from "@web-stream-transforms/helpers";

const result = source
  .pipeThrough(new FilterTransformStream((value: number) => value > 0))
  .pipeThrough(new MapTransformStream((value) => value * 2))
  .pipeThrough(new FlatMapTransformStream((value) => [value, value + 1]))
  .pipeThrough(new TakeTransformStream(10))
  .pipeThrough(new ChunkTransformStream(4));
```

## Transforms

All callback-based transforms (`Map`, `Filter`, `FlatMap`, `Tap`, `Scan`, `TakeWhile`, `DropWhile`) accept both synchronous and asynchronous (`PromiseLike`) callbacks.

- `MapTransformStream(mapper, options?)` maps each chunk to one chunk.
- `FilterTransformStream(predicate, options?)` forwards chunks matching a predicate.
- `TakeTransformStream(count, options?)` forwards at most `count` chunks, then terminates the transform.
- `TakeWhileTransformStream(predicate, options?)` forwards chunks while `predicate` returns `true`, then terminates the transform.
- `DropTransformStream(count, options?)` skips the first `count` chunks.
- `DropWhileTransformStream(predicate, options?)` skips leading chunks while `predicate` returns `true`, then forwards the first non-matching chunk and all subsequent chunks.
- `FlatMapTransformStream(mapper, options?)` maps each chunk to a synchronous or asynchronous iterable of chunks.
- `ScanTransformStream(reducer, initialValue, options?)` accumulates state across chunks and emits each updated accumulator.
- `TapTransformStream(observer, options?)` invokes a side-effect observer for each chunk and forwards the chunk unchanged.
- `ChunkTransformStream(size, options?)` groups input chunks into arrays of `size`. The last partial array is emitted by default; set `flushRemainder: false` to discard it.

Counts must be non-negative safe integers (`RangeError` otherwise). Chunk sizes must be positive safe integers (`RangeError` otherwise). Transform options accept standard Web Streams queuing strategies for each side.

## Stream Behavior Notes

- **`TakeTransformStream` / `TakeWhileTransformStream`**: Call `controller.terminate()` once the stopping condition is reached (or immediately in `start()` for `TakeTransformStream(0)`). When composed with `pipeThrough()`, terminating the transform cancels the upstream readable stream so no further chunks need to be produced.
- **`FlatMapTransformStream`**: Awaits the mapper result and iterates with `for await`, enqueuing every yielded item from the current input chunk before pulling the next input chunk. Backpressure applies between input chunks rather than per yielded item, so avoid returning unbounded or infinite iterables from a single chunk.
- **`ChunkTransformStream`**: Emits buffered items in groups of `size`. Any remaining partial group is emitted on `flush()` by default (`flushRemainder: true`), or discarded when `flushRemainder: false`.

## Development

```sh
npm install
npm run lint
npm run typecheck
npm run build
```

## License

MIT
