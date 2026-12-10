# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Added

- Added shorthand factory functions to `@web-stream-transforms/helpers` (`map`, `filter`, `take`, `takeWhile`, `drop`, `dropWhile`, `flatMap`, `scan`, `tap`, `chunk`), `@web-stream-transforms/helpers/binary` (`chunk`, `take`, `drop`, `split`), and `@web-stream-transforms/helpers/text` (`line`, `split`, `join`).
- Added shorthand factory functions to `@web-stream-transforms/base-n`: generic `encode` / `decode` at the root, and codec-specific `encode` / `decode` at each codec subpath (`hex`, `base32`, `base58`, `base64`, `base85`) that accept merged codec and stream options in one call.

## [1.0.0] - 2026-12-09

### Added

- Added `@web-stream-transforms/helpers` with generic transforms (`MapTransformStream`, `FilterTransformStream`, `TakeTransformStream`, `TakeWhileTransformStream`, `DropTransformStream`, `DropWhileTransformStream`, `FlatMapTransformStream`, `ScanTransformStream`, `TapTransformStream`, `ChunkTransformStream`), binary subpath `@web-stream-transforms/helpers/binary` (`BinaryChunkTransformStream`, `BinaryTakeTransformStream`, `BinaryDropTransformStream`, `BinarySplitTransformStream`), and text subpath `@web-stream-transforms/helpers/text` (`TextLineTransformStream`, `TextSplitTransformStream`, `TextJoinTransformStream`).
- Added `@web-stream-transforms/base-n` with pluggable `BaseNEncoderStream` / `BaseNDecoderStream` and `hex` (`base16`), `base32`, `base58` (with Base58Check), `base64`, and `base85` codecs.

[Unreleased]: https://github.com/web-stream-transforms/web-stream-transforms/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/web-stream-transforms/web-stream-transforms/releases/tag/v1.0.0
