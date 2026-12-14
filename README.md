# Web Stream Transforms

Small, composable, zero-dependency `TransformStream` utilities for the [Web Streams API](https://streams.spec.whatwg.org/).

[![CI](https://github.com/web-stream-transforms/web-stream-transforms/actions/workflows/test.yml/badge.svg)](https://github.com/web-stream-transforms/web-stream-transforms/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

## Packages

| Package | npm | Subpaths | Description |
| --- | --- | --- | --- |
| [`@web-stream-transforms/helpers`](./packages/helpers) | [![npm](https://img.shields.io/npm/v/@web-stream-transforms/helpers)](https://www.npmjs.com/package/@web-stream-transforms/helpers) | `./binary`, `./text` | Generic, binary, and text transforms — the `TransformStream` analogue of Iterator helpers, plus `partition` two-way splits, `zip` / `concat` multi-input combining, and terminal functions that consume a stream into a promise. See the package README for the full list. |
| [`@web-stream-transforms/base-n`](./packages/base-n) | [![npm](https://img.shields.io/npm/v/@web-stream-transforms/base-n)](https://www.npmjs.com/package/@web-stream-transforms/base-n) | `./hex`, `./base32`, `./base58`, `./base64`, `./base85` | Pluggable `BaseNEncoderStream` / `BaseNDecoderStream` with Base16 (Hex), Base32 (RFC 4648 / Crockford), Base58 / Base58Check, Base64 / Base64URL, and Base85 (Ascii85 / Z85 / RFC 1924 alphabet) codecs. |
| [`@web-stream-transforms/digest`](./packages/digest) | [![npm](https://img.shields.io/npm/v/@web-stream-transforms/digest)](https://www.npmjs.com/package/@web-stream-transforms/digest) | `./sha256`, `./sha384`, `./sha512`, `./crc32`, `./crc32c`, `./adler32`, `./hmac`, `./verify` | Passthrough `DigestTransformStream` with pluggable algorithms (SHA-256, SHA-384, SHA-512, CRC32, CRC32C, Adler-32) that computes an incremental digest over a byte stream and exposes it as a promise, plus `hmac()` for keyed MACs, `VerifyTransformStream` / `timingSafeEqual` for end-of-stream verification, and `digestStream()` to consume a stream into a digest. |
| [`@web-stream-transforms/crypto`](./packages/crypto) | [![npm](https://img.shields.io/npm/v/@web-stream-transforms/crypto)](https://www.npmjs.com/package/@web-stream-transforms/crypto) | — | `EncryptTransformStream` / `DecryptTransformStream` for streaming authenticated encryption (AES-GCM with HKDF-SHA-256 per-stream keys, Tink AES-GCM-HKDF streaming AEAD wire format), releasing only verified plaintext segment by segment. |

All four packages share the [`web-stream-transforms` npm keyword](https://www.npmjs.com/search?q=keywords:web-stream-transforms).

## Features

- **Zero runtime dependencies**: Built exclusively on standard Web APIs (`Web Streams API`, and `Web Crypto API` for Base58Check and streaming encryption).
- **Composable by default**: Standard `TransformStream` subclasses that chain cleanly with `.pipeThrough()` (plus `PartitionStream`, which splits one stream into two outputs instead, `zip` / `concat`, which combine multiple inputs into one output, and terminal functions that consume a stream into a promise).
- **TypeScript-first & tree-shakeable**: Full `.d.ts` declarations, `sideEffects: false`, ESM-native with Node.js 24+ `require()` compatibility.
- **Chunk-boundary safe**: Streaming codecs, line/delimiter splitters, and binary re-chunkers handle arbitrary chunk splits cleanly.

## Install

Each package is published independently and none depends on another, so install only what you need:

```sh
npm install @web-stream-transforms/helpers
# or: @web-stream-transforms/base-n, @web-stream-transforms/digest, @web-stream-transforms/crypto
```

## Usage

### Generic, Text, and Binary Stream Pipelines (`@web-stream-transforms/helpers`)

```ts
import { chunk, filter, map } from "@web-stream-transforms/helpers";
import { line } from "@web-stream-transforms/helpers/text";
import { BinaryChunkTransformStream } from "@web-stream-transforms/helpers/binary";

// Parse non-empty NDJSON lines from a fetch() response and batch them by 100.
// Every transform class also has a shorthand factory like these; the class
// form (MapTransformStream, TextLineTransformStream, ...) works the same.
const batches = response.body!
  .pipeThrough(new TextDecoderStream())
  .pipeThrough(line({ maxLineLength: 64 * 1024 }))
  .pipeThrough(filter((text) => text.length > 0))
  .pipeThrough(map((text) => JSON.parse(text)))
  .pipeThrough(chunk(100));

// Re-chunk an arbitrary byte stream into fixed 4 KiB Uint8Array blocks
const blocks = byteStream.pipeThrough(new BinaryChunkTransformStream(4096));
```

### Streaming Base-N Encoding & Decoding (`@web-stream-transforms/base-n`)

```ts
import { BaseNDecoderStream, BaseNEncoderStream, base64 } from "@web-stream-transforms/base-n";
import { TextLineTransformStream } from "@web-stream-transforms/helpers/text";

// Encode binary chunks into 64-character PEM-wrapped Base64 lines
const pemBody = pemByteStream.pipeThrough(
  new BaseNEncoderStream(base64(), { lineLength: 64, lineSeparator: "\n" }),
);

// Decode Base64 directly from a fetch() byte stream (no TextDecoderStream required)
const decoded = base64Response.body!.pipeThrough(new BaseNDecoderStream(base64()));

// Decode line-delimited Base64 records independently in O(1) memory
const records = recordsResponse.body!
  .pipeThrough(new TextDecoderStream())
  .pipeThrough(new TextLineTransformStream({ maxLineLength: 64 * 1024 }))
  .pipeThrough(new BaseNDecoderStream(base64(), { mode: "record" }));
```

### Incremental Hashing & Checksums (`@web-stream-transforms/digest`)

```ts
import { DigestTransformStream, sha256 } from "@web-stream-transforms/digest";

// Pass bytes through unchanged while computing their SHA-256 digest
// (crypto.subtle.digest() is one-shot and cannot hash a stream incrementally)
const stream = new DigestTransformStream(sha256());
await response.body!.pipeThrough(stream).pipeTo(cacheWritable);
const digestBytes = await stream.digest; // Uint8Array, resolves once the input ends
```

### Streaming Authenticated Encryption (`@web-stream-transforms/crypto`)

```ts
import { decrypt, encrypt } from "@web-stream-transforms/crypto";

const key = crypto.getRandomValues(new Uint8Array(32));
const additionalData = new TextEncoder().encode("file-id-1234");

// crypto.subtle.encrypt() is one-shot; this encrypts segment by segment
await response.body!
  .pipeThrough(encrypt(key, { additionalData }))
  .pipeTo(ciphertextWritable);

// Decrypt into a temporary sink and commit only after normal close:
// plaintext flows before the whole stream is authenticated.
try {
  await ciphertextReadable
    .pipeThrough(decrypt(key, { additionalData }))
    .pipeTo(temporaryWritable);
} catch (error) {
  await discardTemporary();
  throw error;
}
await commitTemporary();
```

See each package's README for full API details and options, and [`examples/`](./examples/README.md) for runnable end-to-end examples:

- [`packages/helpers/README.md`](./packages/helpers/README.md)
- [`packages/base-n/README.md`](./packages/base-n/README.md)
- [`packages/digest/README.md`](./packages/digest/README.md)
- [`packages/crypto/README.md`](./packages/crypto/README.md)

## Development

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
npm run test:smoke
npm run test:examples
```

Packages live under `packages/*` and can be published independently.

## Publishing & Releases

- **Primary registry**: Packages are published to [npm](https://www.npmjs.com/) as the standard registry for consumers (`npm install @web-stream-transforms/<name>`), and mirrored to GitHub Packages.
- **Automated release workflow**: Publishing a GitHub Release triggers `.github/workflows/publish.yml`, which runs `lint`, `typecheck`, `build`, `test:smoke`, and `test`, then stages packages to npm via `npm stage publish --provenance` (requiring manual approval with 2FA via `npm stage approve`) and publishes to GitHub Packages.
- **Manual workflow dispatch**: `.github/workflows/publish.yml` can also be triggered manually from GitHub Actions. `dry_run` defaults to `true` for safety; uncheck it to perform a real publish.

## License

MIT
