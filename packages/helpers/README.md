# @web-stream-transforms/helpers

A small set of type-safe `TransformStream` classes for the Web Streams API. The transforms work with any chunk type and compose with `pipeThrough()`.

## Requirements

- Node.js 24 or newer for package tooling
- A runtime with the Web Streams API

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

- `MapTransformStream(mapper, options?)` maps each chunk to one chunk.
- `FilterTransformStream(predicate, options?)` forwards chunks matching a predicate.
- `TakeTransformStream(count, options?)` forwards at most `count` chunks, then terminates the transform.
- `DropTransformStream(count, options?)` skips the first `count` chunks.
- `FlatMapTransformStream(mapper, options?)` maps each chunk to a synchronous or asynchronous iterable of chunks.
- `ChunkTransformStream(size, options?)` groups input chunks into arrays of `size`. The last partial array is emitted by default; set `flushRemainder: false` to discard it.

Counts must be non-negative safe integers. Chunk sizes must be positive safe integers. Transform options accept standard Web Streams queuing strategies for each side.

## Development

```sh
npm install
npm run lint
npm run typecheck
npm run build
```

## License

MIT
