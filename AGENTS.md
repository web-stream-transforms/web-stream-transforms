# Agent Guide

## Repository Overview

- ESM TypeScript monorepo using npm workspaces (`packages/*`), targeting Node.js `>=24`.
- Publishable packages are released independently with `"sideEffects": false` and ESM-native exports (compatible with Node.js 24+ `require()`):
  - `@web-stream-transforms/helpers` (`packages/helpers`): generic transforms at `.`, plus `./binary` and `./text` subpath exports.
  - `@web-stream-transforms/base-n` (`packages/base-n`): `BaseNEncoderStream`, `BaseNDecoderStream`, and codecs at `.` plus `./hex`, `./base32`, `./base58`, `./base64`, and `./base85`.
  - `@web-stream-transforms/digest` (`packages/digest`): passthrough `DigestTransformStream` and `digest` shorthand with pluggable algorithms at `.` plus `./sha256`, `./sha384`, `./sha512`, `./crc32`, `./crc32c`, and `./adler32`, `hmac` at `.` and `./hmac`, verification (`VerifyTransformStream`, `verify`, `timingSafeEqual`, `DigestMismatchError`) at `.` and `./verify`, and the sink-shaped `digestStream` at `.` only.
  - `@web-stream-transforms/crypto` (`packages/crypto`): `EncryptTransformStream` / `DecryptTransformStream`, `encrypt` / `decrypt` shorthands, and `DecryptError` at `.` only (streaming AES-GCM-HKDF AEAD, Tink-compatible wire format).
- Keep runtime packages free of runtime dependencies and built exclusively on standard Web APIs (Web Streams API, and Web Crypto API for Base58Check and `@web-stream-transforms/crypto`). Do not import `node:*` modules in `packages/*/src/`.

## Coding Conventions

- **TypeScript strictness**: `tsconfig.base.json` enables `strict`, `NodeNext` module resolution, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`. Preserve these guarantees; avoid broad casts or weakening types.
- **Formatting & linting**: Follow `.editorconfig` (2-space indent, LF line endings, 100-char line length for code) and `eslint.config.mts` (`@stylistic/eslint-plugin` recommended, double quotes, required semicolons, `typescript-eslint` type-checked rules, `@typescript-eslint/no-deprecated`). Prefix intentionally unused identifiers with `_`. Note that `npm run lint` also checks JSON/JSONC and Markdown (GFM) files.
- **Imports & exports**: Use `.js` extensions in relative TypeScript imports (`NodeNext`), and use `import type` / `export type` for type-only imports and exports.
- **TransformStream design**:
  - Subclass `TransformStream` and accept an options object extending `TransformStreamOptions<Input, Output>` (`writableStrategy`, `readableStrategy`), forwarding both strategies to `super(...)`.
  - In `@web-stream-transforms/helpers` (`.`, `./binary`, `./text`), pair every `*TransformStream` class with its shorthand factory function (e.g. `MapTransformStream` + `map`) and export both from the barrel `index.ts`.
  - APIs that are not `TransformStream`s and have no natural class form (the terminal consuming functions in `@web-stream-transforms/helpers`, and multi-input functions when added) are function-only; the class/shorthand pairing rule above does not apply to them. (`PartitionStream` is the exception: not a `TransformStream`, but it does have a class form paired with `partition`.)
  - Add concise JSDoc comments to public classes, functions, options interfaces, and properties.
  - Validate numeric and option arguments explicitly (e.g. `Number.isSafeInteger`), throwing `RangeError` for invalid values/limits and `TypeError` for invalid types (such as non-`BufferSource` inputs).
- **Web Streams & binary safety**:
  - Preserve Web Streams semantics: backpressure, error propagation, empty chunks, arbitrary chunk boundaries, `flush()` behavior, and early termination (`controller.terminate()`). Avoid buffering beyond what the transform requires, and provide bounded-memory options (e.g. `maxLineLength`, `maxChunkByteLength`) where unbounded buffering could occur.
  - Binary inputs accept `AllowSharedBufferSource` and normalize via `toUint8Array()`. In `packages/helpers/src/binary`, normalize non-plain `Uint8Array` views (including Node.js `Buffer`) and avoid leaking shared backing buffers through view/slice mutations.

## Testing & Coverage

- Place Vitest tests alongside implementation files (`*.test.ts`). Cover observable behavior, error cases, chunk boundaries, empty chunks, `flush()`, and queuing strategies where applicable.
- **100% coverage is enforced in CI** (`.github/workflows/test.yml` requires 100% line and 100% branch coverage across `packages/*/src/`). Keep every branch reachable and tested rather than adding dead defensive branches.
- Vitest (`vitest.config.ts`) automatically aliases workspace package and subpath imports to `src/*.ts`, so unit tests run directly against source.

## Keeping Exports, Smoke Tests, and Docs in Sync

When adding or changing public APIs, subpaths, packages, or examples:

- Update the package's barrel exports and `package.json` `exports` map.
- Update `utils/smoke-test.ts` (which packs tarballs and verifies ESM imports, CJS `require()`, runtime behavior, and `.d.ts` typechecking with `skipLibCheck: false`).
- Update the relevant package `README.md`, root `README.md` if package summaries change, and `CHANGELOG.md` under `## [Unreleased]` for notable user-facing changes.
- If adding a new workspace package, also add its `tsconfig.build.json` to root `tsconfig.json` `references` and register it in `utils/smoke-test.ts`.
- If adding a new example under `examples/`, add its `tsc -p ... --noEmit` check to root `package.json`'s `typecheck` script. Add it to the `test:examples` script (which CI executes) only if it is headless, self-terminating, non-interactive, and network-free; browser/server/interactive examples stay out of `test:examples` and document their manual run steps instead. See `examples/README.md`.

## Validation Commands

Run from the repository root:

```sh
npm run lint
npm run typecheck
npm test
```

To match the CI 100% coverage gate:

```sh
npx vitest run --coverage.enabled true --coverage.thresholds.lines=100 --coverage.thresholds.branches=100
```

For build, packaging, export, or release-related changes (build before running smoke tests):

```sh
npm run build
npm run test:smoke
```

## Project Layout

- `packages/helpers/src/`: generic transforms, `binary/` subpath, `text/` subpath, and shared `types.ts`.
- `packages/base-n/src/`: `BaseNEncoderStream`, `BaseNDecoderStream`, `codecs/` (`hex`, `base32`, `base58`, `base64`, `base85`), `types.ts`, and `utils.ts`.
- `packages/crypto/src/`: `EncryptTransformStream`, `DecryptTransformStream`, `DecryptError`, `core.ts`, `types.ts`, and `utils.ts`.
- `packages/digest/src/`: `DigestTransformStream`, `digestStream`, `hmac`, `verify`, `algorithms/` (`sha256`, `sha384`, `sha512`, `sha512Core`, `crc32`, `crc32c`, `crc32Core`, `adler32`), `types.ts`, and `utils.ts`.
- `examples/`: runnable examples (`base64-chunk-boundaries/`, `base-n-record-mode/`, `crypto-streaming-encryption/`, `digest-verify/`, `helpers-ndjson-pipeline/`) with standalone TypeScript configs; typechecked via root `typecheck` and executed via `npm run test:examples`.
- `utils/smoke-test.ts`: isolated packed-tarball ESM, CJS, and `.d.ts` consumer verification.
- `.github/workflows/`: CI checks (`test.yml`) and npm/GitHub Packages release workflow (`publish.yml`).
