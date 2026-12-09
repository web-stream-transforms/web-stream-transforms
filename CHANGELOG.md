# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

## [1.0.0] - 2026-12-09

### Added

- Added `@web-stream-transforms/helpers` with generic transforms (`MapTransformStream`, `FilterTransformStream`, `TakeTransformStream`, `TakeWhileTransformStream`, `DropTransformStream`, `DropWhileTransformStream`, `FlatMapTransformStream`, `ScanTransformStream`, `TapTransformStream`, `ChunkTransformStream`), binary subpath `@web-stream-transforms/helpers/binary` (`BinaryChunkTransformStream`, `BinaryTakeTransformStream`, `BinaryDropTransformStream`, `BinarySplitTransformStream`), and text subpath `@web-stream-transforms/helpers/text` (`TextLineTransformStream`, `TextSplitTransformStream`, `TextJoinTransformStream`).
- Added `@web-stream-transforms/base-n` with pluggable `BaseNEncoderStream` / `BaseNDecoderStream` and `hex` (`base16`), `base32`, `base58` (with Base58Check), `base64`, and `base85` codecs.

[Unreleased]: https://github.com/web-stream-transforms/web-stream-transforms/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/web-stream-transforms/web-stream-transforms/releases/tag/v1.0.0
