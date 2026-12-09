# @web-stream-transforms/text-helpers

Text `TransformStream` helpers for the Web Streams API: line splitting (`\n` / `\r\n`), string delimiter splitting, and O(1) streaming joining.

## Requirements

- **Runtime**: Any JavaScript runtime with the Web Streams API (`TransformStream`, `ReadableStream`, `WritableStream`).
- **Node.js**: Node.js 24 or newer is declared in `engines` for package tooling and native CommonJS `require()` support for ESM packages.

## Install

```sh
npm install @web-stream-transforms/text-helpers
```

## Usage

```ts
import {
  TextJoinTransformStream,
  TextLineTransformStream,
  TextSplitTransformStream,
} from "@web-stream-transforms/text-helpers";

// Split a decoded text stream into lines (handles LF and CRLF across chunk boundaries)
const lines = response.body!
  .pipeThrough(new TextDecoderStream())
  .pipeThrough(new TextLineTransformStream({ maxLineLength: 64 * 1024 }));

// Re-join streamed line records with trailing newlines in O(1) memory
const ndjson = lines.pipeThrough(
  new TextJoinTransformStream("\n", { trailingSeparator: true }),
);

// Split on a custom string delimiter
const fields = textStream.pipeThrough(
  new TextSplitTransformStream(",", { maxChunkLength: 1024 }),
);
```

## Transforms

- `TextLineTransformStream(options?)`: Splits a string stream into lines delimited by `\n` or `\r\n` across arbitrary chunk boundaries. Supports `includeLineEnding?: boolean` (default `false`) and `maxLineLength?: number` (in UTF-16 code units; throws `RangeError` if exceeded).
- `TextSplitTransformStream(delimiter, options?)`: Splits a string stream on a non-empty `delimiter` string across arbitrary chunk boundaries. Supports `includeDelimiter?: boolean` (default `false`) and `maxChunkLength?: number` (in UTF-16 code units; throws `RangeError` if exceeded).
- `TextJoinTransformStream(separator, options?)`: Inserts `separator` between adjacent chunks in O(1) memory without buffering the full stream. With `trailingSeparator: false` (default), the first chunk is emitted as-is and subsequent chunks are prefixed with `separator`; with `trailingSeparator: true`, `separator` is appended to every chunk.

## Stream Behavior Notes

- **Backpressure**: `TextLineTransformStream` and `TextSplitTransformStream` enqueue all complete records produced from a single input chunk before pulling the next input chunk. Backpressure applies between input chunks rather than per emitted record.
- **Trailing delimiters**: Both `TextLineTransformStream` and `TextSplitTransformStream` treat a trailing delimiter as terminating the final record rather than starting a new empty record (for example, `"a,b,"` split by `","` yields `["a", "b"]`, and `"one\ntwo\n"` yields `["one", "two"]`).
- **Line endings & length limits**: `TextLineTransformStream` splits on `\n` and `\r\n` (standalone `\r` not followed by `\n` is preserved). `maxLineLength` and `maxChunkLength` measure UTF-16 code units (`string.length`) and bound each emitted/buffered record, rather than capping temporary strings created from an oversized single input chunk.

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
