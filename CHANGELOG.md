# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Added

- Added shorthand factory functions to `@web-stream-transforms/helpers` (`map`, `filter`, `take`, `takeWhile`, `drop`, `dropWhile`, `flatMap`, `scan`, `tap`, `chunk`), `@web-stream-transforms/helpers/binary` (`chunk`, `take`, `drop`, `split`), and `@web-stream-transforms/helpers/text` (`line`, `split`, `join`).
- Added shorthand factory functions to `@web-stream-transforms/base-n`: generic `encode` / `decode` at the root, and codec-specific `encode` / `decode` at each codec subpath (`hex`, `base32`, `base58`, `base64`, `base85`) that accept merged codec and stream options in one call.
- Added `PartitionStream` and the `partition` shorthand to `@web-stream-transforms/helpers`: a predicate-based two-way split of one stream into `matched` and `unmatched` readable streams, evaluating the predicate exactly once per chunk, with type-guard narrowing for both outputs, backpressure that only blocks while both outputs are full, and an optional `maxBufferedChunks` per-output buffering limit. Without a type guard, both outputs keep the chunk type (no output type collapses to `never`), the queuing strategies accept the narrowed output types, and aborting the writable side errors both outputs even while a write is waiting for the outputs to unblock. The `partition` shorthand infers the chunk type from the source stream alone, so generic type guards (for example `(chunk: unknown) => chunk is string`) also narrow both outputs when passed inline.

## [1.0.0] - 2026-12-09

### Added

- Added `@web-stream-transforms/helpers` with generic transforms (`MapTransformStream`, `FilterTransformStream`, `TakeTransformStream`, `TakeWhileTransformStream`, `DropTransformStream`, `DropWhileTransformStream`, `FlatMapTransformStream`, `ScanTransformStream`, `TapTransformStream`, `ChunkTransformStream`), binary subpath `@web-stream-transforms/helpers/binary` (`BinaryChunkTransformStream`, `BinaryTakeTransformStream`, `BinaryDropTransformStream`, `BinarySplitTransformStream`), and text subpath `@web-stream-transforms/helpers/text` (`TextLineTransformStream`, `TextSplitTransformStream`, `TextJoinTransformStream`).
- Added `@web-stream-transforms/base-n` with pluggable `BaseNEncoderStream` / `BaseNDecoderStream` and `hex` (`base16`), `base32`, `base58` (with Base58Check), `base64`, and `base85` codecs.

[Unreleased]: https://github.com/web-stream-transforms/web-stream-transforms/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/web-stream-transforms/web-stream-transforms/releases/tag/v1.0.0
