# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Added

- Added terminal functions `toArray`, `forEach`, `reduce`, `some`, `every`, and `find` to `@web-stream-transforms/helpers` (root entry point, function form only). Each consumes a source stream and resolves with a value, mirroring the Iterator helpers terminal methods: callbacks receive `(chunk, index)`, may be synchronous or asynchronous, and run sequentially; `some` / `every` / `find` cancel the source on early termination (`find` supports synchronous type-guard narrowing), `reduce` requires an `initialValue`, and `toArray` accepts a `maxItems` cap that rejects with a `RangeError` and cancels the source when exceeded. All six accept `options.signal` for abort (rejecting with `signal.reason` and cancelling the source without awaiting cancellation completion, including for an already-aborted signal) and `options.onCancelError`, which is notified when cancelling the source fails; cancellation failure never replaces the already-determined result. Invalid arguments reject (rather than throwing synchronously) before the source is locked or cancelled.

- Added `UniqueTransformStream` / `unique`, `DistinctUntilChangedTransformStream` / `distinctUntilChanged`, and `SlidingWindowTransformStream` / `slidingWindow` to `@web-stream-transforms/helpers`. `unique` forwards only the first chunk per distinct key (SameValueZero comparison, optional synchronous or asynchronous `keySelector(chunk, index)`, and an optional `maxTrackedKeys` cap that errors with a `RangeError` when a previously unseen key would exceed it, while already-seen keys keep being dropped silently; tracked keys are never evicted, so without a cap memory grows with the number of distinct keys). `distinctUntilChanged` drops adjacent duplicates while retaining only the previous key. `slidingWindow(size, { step })` emits overlapping full windows of the most recent `size` chunks starting every `step` chunks (a `step` larger than `size` skips the chunks between windows, and a trailing partial window is never emitted).

### Changed

- `@web-stream-transforms/helpers` (binary subpath) and `@web-stream-transforms/base-n` now recognize cross-realm `ArrayBuffer`/`SharedArrayBuffer` inputs via brand checks instead of `instanceof`, matching `@web-stream-transforms/digest`: buffers and views from another realm (for example another `vm` context or iframe) are accepted as the declared `AllowSharedBufferSource` input type promises, and `SharedArrayBuffer`-backed inputs are copied on normalization so later mutation of the shared memory cannot change bytes already consumed (previously, shared inputs to `helpers`/`base-n` were passed through without copying, so later shared mutation could leak into bytes already consumed). In `base-n`, `Uint8Array` subclass inputs such as Node.js `Buffer` are now also normalized into plain `Uint8Array` views, matching `helpers` and `digest`, instead of being passed through as-is.
- `@web-stream-transforms/digest` input normalization now avoids a per-chunk exception on ordinary (non-shared) chunks via a same-realm `ArrayBuffer` fast path in its shared-buffer check; `helpers` (binary subpath) and `base-n` include the same fast path from the start of their brand-check adoption above. No behavior change.
- Added the `web-stream-transforms` keyword to all packages (`helpers`, `base-n`, and `digest`).

## [1.1.0] - 2026-12-11

### Added

- Added `@web-stream-transforms/digest`, a new package with a passthrough `DigestTransformStream` and the `digest` shorthand factory that compute an incremental digest over a byte stream and expose it as a `digest` promise (plus an optional `onDigest` callback). It ships pluggable pure TypeScript algorithms with per-algorithm subpaths: SHA-256 (`./sha256`), CRC32 (`./crc32`), and CRC32C (`./crc32c`), each subpath also providing its own specialized `digest` shorthand. Custom `DigestAlgorithm` implementations can be plugged in; digest values are always `Uint8Array` (checksums are 4 big-endian bytes). Cross-realm `ArrayBuffer`/`SharedArrayBuffer` inputs are recognized (shared inputs are copied on normalization).
- Added shorthand factory functions to `@web-stream-transforms/helpers` (`map`, `filter`, `take`, `takeWhile`, `drop`, `dropWhile`, `flatMap`, `scan`, `tap`, `chunk`), `@web-stream-transforms/helpers/binary` (`chunk`, `take`, `drop`, `split`), and `@web-stream-transforms/helpers/text` (`line`, `split`, `join`).
- Added shorthand factory functions to `@web-stream-transforms/base-n`: generic `encode` / `decode` at the root, and codec-specific `encode` / `decode` at each codec subpath (`hex`, `base32`, `base58`, `base64`, `base85`) that accept merged codec and stream options in one call.
- Added `PartitionStream` and the `partition` shorthand to `@web-stream-transforms/helpers`: a predicate-based two-way split of one stream into `matched` and `unmatched` readable streams, evaluating the predicate exactly once per chunk, with type-guard narrowing for both outputs, backpressure that only blocks while both outputs are full, and an optional `maxBufferedChunks` per-output buffering limit. Without a type guard, both outputs keep the chunk type; the queuing strategies accept the narrowed output types, and aborting the writable side errors both outputs even while a write is waiting for the outputs to unblock. The `partition` shorthand infers the chunk type from the source stream alone, so generic type guards (for example `(chunk: unknown) => chunk is string`) also narrow both outputs when passed inline.

## [1.0.0] - 2026-12-09

### Added

- Added `@web-stream-transforms/helpers` with generic transforms (`MapTransformStream`, `FilterTransformStream`, `TakeTransformStream`, `TakeWhileTransformStream`, `DropTransformStream`, `DropWhileTransformStream`, `FlatMapTransformStream`, `ScanTransformStream`, `TapTransformStream`, `ChunkTransformStream`), binary subpath `@web-stream-transforms/helpers/binary` (`BinaryChunkTransformStream`, `BinaryTakeTransformStream`, `BinaryDropTransformStream`, `BinarySplitTransformStream`), and text subpath `@web-stream-transforms/helpers/text` (`TextLineTransformStream`, `TextSplitTransformStream`, `TextJoinTransformStream`).
- Added `@web-stream-transforms/base-n` with pluggable `BaseNEncoderStream` / `BaseNDecoderStream` and `hex` (`base16`), `base32`, `base58` (with Base58Check), `base64`, and `base85` codecs.

[Unreleased]: https://github.com/web-stream-transforms/web-stream-transforms/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/web-stream-transforms/web-stream-transforms/releases/tag/v1.1.0
[1.0.0]: https://github.com/web-stream-transforms/web-stream-transforms/releases/tag/v1.0.0
