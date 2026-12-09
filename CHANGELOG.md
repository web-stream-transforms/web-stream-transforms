# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Added

- Added `@web-stream-transforms/helpers` with `MapTransformStream`, `FilterTransformStream`, `TakeTransformStream`, `TakeWhileTransformStream`, `DropTransformStream`, `DropWhileTransformStream`, `FlatMapTransformStream`, `ScanTransformStream`, `TapTransformStream`, and `ChunkTransformStream` (with synchronous and asynchronous callback support).
- Added `@web-stream-transforms/binary-helpers` with `BinaryChunkTransformStream`, `BinaryTakeTransformStream`, `BinaryDropTransformStream`, and `BinarySplitTransformStream`.
- Added `@web-stream-transforms/text-helpers` with `TextLineTransformStream`, `TextSplitTransformStream`, and `TextJoinTransformStream`.
- Added `@web-stream-transforms/base-n` with pluggable `BaseNEncoderStream` / `BaseNDecoderStream` and `hex` (`base16`), `base32`, `base58` (with Base58Check), `base64`, and `base85` codecs.

[Unreleased]: https://github.com/web-stream-transforms/web-stream-transforms/compare/v0.1.0...HEAD
