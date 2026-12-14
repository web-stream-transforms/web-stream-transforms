# @web-stream-transforms/digest

Composable, tree-shakeable Web Streams `TransformStream`s for **incremental hashing, HMAC, verification, and checksums**: **SHA-256**, **SHA-384**, **SHA-512**, **CRC32**, **CRC32C**, and **Adler-32**.

> **Hashes vs. checksums — pick the right tool.** SHA-256, SHA-384, and SHA-512 are cryptographic hashes: compared against a trusted digest value, they detect deliberate tampering (a hash alone does not authenticate data if an attacker can replace both the data and the hash — use HMAC for that). CRC32, CRC32C, and Adler-32 are checksums: they detect accidental corruption (bit flips, truncation) only and offer no protection against intentional modification. This package groups them because they share the same streaming shape, not because they are interchangeable.

## Features

- **Streaming by design**: `crypto.subtle.digest()` is one-shot and requires the whole input in memory. `DigestTransformStream` updates the digest chunk by chunk in O(1) memory (plus one hash block), so arbitrarily large files can be hashed as they flow through.
- **Passthrough**: bytes flow through with their content and order unchanged while the digest is computed on the side, and the finished digest is exposed as a promise.
- **Pluggable algorithms**: one stream class paired with algorithm factories (`sha256`, `sha384`, `sha512`, `crc32`, `crc32c`, `adler32`), `hmac()` for keyed MACs, or custom `DigestAlgorithm` implementations.
- **Verification**: `VerifyTransformStream` checks the digest against an expected value at end of stream, and `timingSafeEqual` compares digests/MACs without an early return. `digestStream()` consumes a stream into a digest promise when the bytes themselves are not needed.
- **Zero external runtime dependencies**: built exclusively on the Web Streams API. The hash implementations themselves are pure TypeScript (see the performance note below).
- **Per-algorithm subpaths**: import only the algorithm you need (`@web-stream-transforms/digest/sha256`, `/sha384`, `/sha512`, `/crc32`, `/crc32c`, `/adler32`), plus `/hmac` and `/verify`, mirroring `@web-stream-transforms/base-n`.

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

The root `digest()` factory is shorthand for the stream class, for any algorithm (including custom ones). Each algorithm subpath (that is, every subpath except `./hmac` and `./verify`) also provides a `digest()` shorthand specialized to that algorithm:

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

### HMAC

`hmac(algorithm, key)` returns a `DigestAlgorithm`, so it works with `DigestTransformStream`, `verify()`, and `digestStream()` unchanged:

```ts
import { DigestTransformStream, hmac, sha256 } from "@web-stream-transforms/digest";

const macStream = new DigestTransformStream(hmac(sha256(), keyBytes));
await byteStream.pipeThrough(macStream).pipeTo(sinkWritable);
const mac = await macStream.digest; // Uint8Array, name "hmac-sha256"
```

Only cryptographic hashes can be used: `sha256()` / `sha384()` / `sha512()` return `HmacCapableAlgorithm` (with a `blockLength`), while checksum factories do not, so `hmac(crc32(), key)` is a type error. Nesting `hmac()` inside `hmac()` is likewise a type error by design. Only raw key bytes are accepted, not `CryptoKey` — this pure TypeScript implementation needs the key material, which a non-extractable `CryptoKey` cannot provide. An empty key is legal. The key is defensively copied at call time; the derived inner/outer pads are equivalent to the key and are retained for the lifetime of the returned algorithm object. Temporary buffers are zeroed on a best-effort basis, but erasure of key material from memory is not guaranteed. Custom algorithms can be used with `hmac()` by providing a `blockLength`, making them `HmacCapableAlgorithm`s. Key management is out of scope: do not log keys, and compare MACs with `timingSafeEqual` or `VerifyTransformStream` (below) rather than a hand-written early-return comparison.

### Verification

> **Data flows downstream before verification.** `VerifyTransformStream` passes chunks through unchanged and only learns whether the digest matches at flush time, after every chunk has already been emitted. Combine it with a temporary file or transactional write and discard the result on error. Do not let downstream side effects (database writes, external sends) become irreversible before verification completes, because discarding cannot undo them: do not cause irreversible side effects with data that flowed before the authenticity of the whole stream was established. If the stream is cancelled or aborted before flush, no verification happens and no mismatch error is raised; do not treat cancellation as successful verification.

```ts
import { verify, sha384 } from "@web-stream-transforms/digest";

// Write to a temporary location first; only promote it if this resolves.
try {
  await downloadBody.pipeThrough(verify(sha384(), expectedDigest)).pipeTo(tempWritable);
} catch (error) {
  await discardTemp();
  throw error;
}
```

On mismatch the stream errors with `DigestMismatchError` (carrying only the non-secret `algorithm` name — never the expected or actual digest, which could serve as an oracle for HMAC verification), so `pipeTo()` rejects and the caller can discard the result. The expected value is validated in the constructor (`RangeError` on length mismatch) and defensively copied.

`timingSafeEqual(a, b)` compares two digests/MACs without an early return on the first differing byte, for cases where a verify stream is not the right shape. It returns `false` for different lengths (unlike Node.js `crypto.timingSafeEqual`, which throws); the length itself is not hidden and is assumed to be public information. It is intended for fixed-length digest/MAC comparison — do not use it to compare variable-length secrets. The comparison is best-effort only: strict constant time cannot be guaranteed in the presence of JIT compilation, garbage collection, and caches, so if timing attacks are a realistic threat, perform verification inside a trust boundary. The same caveat applies to the comparison inside `VerifyTransformStream`.

### Consuming a stream into a digest: `digestStream()`

When the bytes themselves are not needed downstream, `digestStream(source, algorithm, options?)` (root entry point only; there is no dedicated subpath) consumes the source and resolves with the digest:

```ts
import { digestStream, sha256 } from "@web-stream-transforms/digest";

const digestBytes = await digestStream(byteStream, sha256(), { signal });
```

This mirrors the helpers terminal functions' `{ signal }` shape, but there is deliberately no `onCancelError` option: `digestStream` has no early termination, so no determined result can be overturned by a cancellation failure. Abort and error handling follow standard `pipeTo` semantics: `pipeTo` waits for `source.cancel()` to settle (a source that never settles can hang), and if that cancellation rejects, the promise rejects with the cancellation failure in place of the original abort reason or chunk `TypeError`. Invalid arguments reject with `TypeError` before the source is locked or cancelled, leaving the source with the caller; `options.signal` is checked by the standard `pipeTo` WebIDL brand check.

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

## Algorithms & Subpaths

| Subpath | Factory | Output | Purpose |
| --- | --- | --- | --- |
| `./sha256` | `sha256()` | 32 bytes | Cryptographic hash (FIPS 180-4); change detection against a trusted digest, content addressing |
| `./sha384` | `sha384()` | 48 bytes | Cryptographic hash (FIPS 180-4); Subresource Integrity (`sha384-...`), certificates |
| `./sha512` | `sha512()` | 64 bytes | Cryptographic hash (FIPS 180-4); change detection against a trusted digest, content addressing |
| `./crc32` | `crc32()` | 4 bytes, big-endian | CRC32 (IEEE 802.3) checksum; accidental corruption detection (check value for `"123456789"`: `0xCBF43926`) |
| `./crc32c` | `crc32c()` | 4 bytes, big-endian | CRC32C (Castagnoli) checksum; accidental corruption detection, used by iSCSI and storage systems (check value for `"123456789"`: `0xE3069283`) |
| `./adler32` | `adler32()` | 4 bytes, big-endian | Adler-32 (RFC 1950) checksum; use for zlib compatibility, otherwise prefer CRC32/CRC32C — Adler-32 is weak for short inputs (check value for `"Wikipedia"`: `0x11E60398`) |
| `./hmac` | `hmac(algorithm, key)` | Same as the hash | HMAC (RFC 2104) over SHA-256/384/512; keyed authentication. No `digest()` shorthand on this subpath (a key is required) |
| `./verify` | `verify(algorithm, expected)`, `VerifyTransformStream`, `DigestMismatchError`, `timingSafeEqual` | — | End-of-stream digest verification and best-effort constant-time comparison |

## Performance note

The algorithms are pure TypeScript implementations with no WASM and no Web Crypto dependency (Web Crypto has no incremental hashing API). This keeps the package zero-dependency and portable to every Web Streams runtime, at the cost of raw throughput compared to native or WASM implementations. SHA-512/SHA-384 use hi/lo 32-bit word arithmetic and may be slower than SHA-256. For typical I/O-bound streaming workloads this is rarely the bottleneck; if you need maximum hashing throughput on huge buffers, a native/WASM hasher may be a better fit.

## See Also

- [FIPS 180-4 — Secure Hash Standard (SHS)](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) (SHA-256, SHA-384, SHA-512)
- [RFC 2104 — HMAC: Keyed-Hashing for Message Authentication](https://www.rfc-editor.org/rfc/rfc2104.html)
- [RFC 1950 — ZLIB Compressed Data Format Specification](https://www.rfc-editor.org/rfc/rfc1950.html) (Adler-32)
- [RFC 3720 — Internet Small Computer Systems Interface (iSCSI)](https://www.rfc-editor.org/rfc/rfc3720.html) (CRC32C / Castagnoli)
- [WHATWG Streams Standard](https://streams.spec.whatwg.org/)

## Development

From the repository root:

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
npm run test:smoke
npm run test:examples
```

## License

MIT
