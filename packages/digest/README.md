# @web-stream-transforms/digest

Composable, tree-shakeable Web Streams `TransformStream`s for **incremental hashing and checksums**: **SHA-256**, **CRC32**, and **CRC32C**.

> **Hashes vs. checksums — pick the right tool.** SHA-256 is a cryptographic hash: it detects deliberate tampering. CRC32 and CRC32C are checksums: they detect accidental corruption (bit flips, truncation) only and offer no protection against intentional modification. This package groups them because they share the same streaming shape, not because they are interchangeable.

## Features

- **Streaming by design**: `crypto.subtle.digest()` is one-shot and requires the whole input in memory. `DigestTransformStream` updates the digest chunk by chunk in O(1) memory (plus one hash block), so arbitrarily large files can be hashed as they flow through.
- **Passthrough**: bytes flow through with their content and order unchanged while the digest is computed on the side, and the finished digest is exposed as a promise.
- **Pluggable algorithms**: one stream class paired with algorithm factories (`sha256`, `crc32`, `crc32c`) or custom `DigestAlgorithm` implementations.
- **Zero external runtime dependencies**: built exclusively on the Web Streams API. The hash implementations themselves are pure TypeScript (see the performance note below).
- **Per-algorithm subpaths**: import only the algorithm you need (`@web-stream-transforms/digest/sha256`, `/crc32`, `/crc32c`), mirroring `@web-stream-transforms/base-n`.

## Requirements

- **Runtime**: Any JavaScript runtime with the Web Streams API.
- **Node.js**: Node.js 24 or newer is declared in `engines` for package tooling and native CommonJS `require()` support for ESM packages.

## Install

```sh
npm install @web-stream-transforms/digest
```

## Usage

```ts
import { DigestTransformStream, sha256 } from "@web-stream-transforms/digest";

// Hash a download while it is being written to a cache
const stream = new DigestTransformStream(sha256());
await response.body!.pipeThrough(stream).pipeTo(cacheWritable);
const digestBytes = await stream.digest; // Uint8Array (32 bytes)

// The digest value is always a Uint8Array. Formatting (hex, Base64) is left to
// the caller; a minimal hex rendering looks like this:
const hex = Array.from(digestBytes, (b) => b.toString(16).padStart(2, "0")).join("");
```

### Shorthand factories

The root `digest()` factory is shorthand for the stream class, for any algorithm (including custom ones). Each algorithm subpath also provides a `digest()` shorthand specialized to that algorithm:

```ts
import { crc32c, digest } from "@web-stream-transforms/digest";
import { digest as sha256Digest } from "@web-stream-transforms/digest/sha256";

// Keep a reference to the stream (or use `onDigest`): the checksum is only
// available from `checksumStream.digest` / the callback, and the readable
// side must be consumed to the end for the digest to settle.
const checksumStream = digest(crc32c());
await checksumByteStream.pipeThrough(checksumStream).pipeTo(checksumWritable);
const checksumBytes = await checksumStream.digest; // Uint8Array (4 bytes)

const hashed = hashByteStream.pipeThrough(sha256Digest({
  onDigest: (bytes) => console.log("sha256 ready", bytes),
}));
```

### The `digest` promise lifecycle

`stream.digest` settles exactly once:

| Situation | Result |
| --- | --- |
| Input ends normally | Resolves with the digest (`Uint8Array`) |
| Source or writable side errors | Rejects with the same reason |
| Readable side is cancelled | Rejects with the cancellation reason; if the cancellation has no reason (`undefined`), rejects with an `Error` created for that purpose |
| Cancellation arrives while the final flush is running | The flush outcome wins; the digest settles as if the cancellation had not arrived |
| Nobody awaits `stream.digest` | No unhandled promise rejection is produced |

The readable side must be consumed to the end (for example with `pipeTo()`) for the digest to settle: awaiting `stream.digest` while nobody reads the passthrough output waits forever once backpressure fills the readable queue.

The optional `onDigest` callback runs exactly once, when the digest is determined and before the stream closes. It receives an independent copy of the digest bytes (mutating it does not affect `stream.digest`). If `onDigest` throws or rejects, the stream errors and `stream.digest` rejects with the same reason.

### Passthrough semantics

"Passthrough" guarantees the byte **content and order** of the input, not object identity. Input chunks accept any `AllowSharedBufferSource` and are normalized to `Uint8Array` before flowing on: an `ArrayBuffer` or `DataView` chunk comes out as a `Uint8Array`, and a chunk backed by a `SharedArrayBuffer` is copied so later mutation of the shared memory cannot change bytes already seen. The hash is updated synchronously before each chunk is enqueued, so downstream mutation of a passed-through chunk cannot change the computed digest either.

### Custom algorithms

```ts
import type { DigestAlgorithm } from "@web-stream-transforms/digest";

const byteSum: DigestAlgorithm = {
  name: "byte-sum",
  byteLength: 4,
  create() {
    let sum = 0;
    return {
      update(chunk) {
        for (const byte of chunk) sum = (sum + byte) >>> 0;
      },
      digest() {
        const out = new Uint8Array(4);
        new DataView(out.buffer).setUint32(0, sum);
        return out;
      },
    };
  },
};
```

Hasher contract: `digest()` is called exactly once, when the input ends. Calling `update()` after `digest()` is not supported. Checksum algorithms return their 32-bit value as 4 big-endian bytes.

## Algorithms

| Subpath | Factory | Output | Purpose |
| --- | --- | --- | --- |
| `./sha256` | `sha256()` | 32 bytes | Cryptographic hash (FIPS 180-4); tamper detection, content addressing |
| `./crc32` | `crc32()` | 4 bytes, big-endian | CRC32 (IEEE 802.3) checksum; accidental corruption detection (check value for `"123456789"`: `0xCBF43926`) |
| `./crc32c` | `crc32c()` | 4 bytes, big-endian | CRC32C (Castagnoli) checksum; accidental corruption detection, used by iSCSI and storage systems (check value for `"123456789"`: `0xE3069283`) |

## Performance note

The algorithms are pure TypeScript implementations with no WASM and no Web Crypto dependency (Web Crypto has no incremental hashing API). This keeps the package zero-dependency and portable to every Web Streams runtime, at the cost of raw throughput compared to native or WASM implementations. For typical I/O-bound streaming workloads this is rarely the bottleneck; if you need maximum hashing throughput on huge buffers, a native/WASM hasher may be a better fit.

## Development

From the repository root:

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
npm run test:smoke
```

## License

MIT
