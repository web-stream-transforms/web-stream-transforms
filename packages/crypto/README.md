# @web-stream-transforms/crypto

Streaming authenticated encryption for the Web Streams API: `EncryptTransformStream` /
`DecryptTransformStream` (plus `encrypt` / `decrypt` shorthands) encrypt and decrypt byte
streams segment by segment with AES-GCM, deriving a fresh per-stream key with HKDF-SHA-256.
`crypto.subtle.encrypt()` / `decrypt()` are one-shot and need the whole input in memory;
this package does not.

The sibling package `@web-stream-transforms/digest` covers hashing, HMAC, and checksums;
this package covers encryption. Neither depends on the other.

## Requirements

- **Runtime**: Any JavaScript runtime with the Web Streams API and the Web Crypto API
  (`globalThis.crypto.subtle`).
- **Node.js**: Node.js 24 or newer is declared in `engines` for package tooling and native
  CommonJS `require()` support for ESM packages.

## Install

```sh
npm install @web-stream-transforms/crypto
```

Requires a secure context in browsers (HTTPS or localhost), because it uses
`globalThis.crypto.subtle`. There is no `node:crypto` fallback.

## Usage

Decrypted plaintext is released segment by segment as each segment's authentication tag
verifies, but the authenticity of the **whole** stream is established only when it closes
normally. Write decrypted output to a temporary location and commit it only after normal
close; do not cause irreversible side effects with plaintext that arrived earlier.

```ts
import { decrypt, encrypt } from "@web-stream-transforms/crypto";

const key = crypto.getRandomValues(new Uint8Array(32));
const additionalData = new TextEncoder().encode("file-id-1234");

// Encrypt: response.body -> ciphertext file
await response.body!
  .pipeThrough(encrypt(key, { additionalData }))
  .pipeTo(ciphertextWritable);

// Decrypt into a temporary sink; commit only after the stream closes normally.
try {
  await ciphertextReadable
    .pipeThrough(decrypt(key, { additionalData }))
    .pipeTo(temporaryWritable);
  await commitTemporary(); // only now is the whole plaintext authenticated
} catch (error) {
  await discardTemporary();
  throw error;
}
```

`EncryptTransformStream` / `DecryptTransformStream` classes accept the same arguments if
you prefer the class form. Input chunks may be any `AllowSharedBufferSource`
(`Uint8Array`, other views, `ArrayBuffer`, `SharedArrayBuffer`, including cross-realm
buffers) with arbitrary chunk boundaries; output chunks are `Uint8Array`s, one per segment
(the first encryption output chunk is header plus first segment). Do not rely on chunk
boundaries.

## Keys

The key is either raw key bytes or an HKDF `CryptoKey`:

- **Raw bytes**: exactly 16 or 32 bytes. `keyLength` defaults to the raw key length and
  must not exceed it (a 32-byte raw key with `keyLength: 128` is allowed).
- **HKDF `CryptoKey`** with the `"deriveKey"` usage. Its length is not visible, so
  `keyLength` defaults to 256; **pass `keyLength: 128` explicitly for a 128-bit key**.
  In particular, mixing a 16-byte raw key with the same material as an HKDF `CryptoKey`
  requires `keyLength: 128` on the `CryptoKey` side, or the derived keys differ and
  decryption fails.

An AES-GCM `CryptoKey` cannot be used: its key material cannot feed HKDF. There is no
`crypto.subtle.generateKey("HKDF")`; generate raw bytes and import them as a
non-extractable key (Web Crypto requires HKDF keys to be non-extractable), which can then
be stored in IndexedDB without exposing the bytes:

```ts
const keyBytes = crypto.getRandomValues(new Uint8Array(32));
const key = await crypto.subtle.importKey(
  "raw",
  keyBytes,
  { name: "HKDF" },
  false, // non-extractable
  ["deriveKey"],
);
keyBytes.fill(0);
```

Key generation, storage, distribution, and password-based key derivation are out of scope.
For passwords, derive 16 or 32 bytes with PBKDF2 (or a stronger KDF) yourself and pass
those bytes as the raw key.

Key bytes and `additionalData` are copied synchronously in the constructor, so you may
reuse or zero your buffers immediately afterwards. Our copy of a raw key is zeroed on a
best-effort basis after import; complete erasure from memory is not guaranteed.
Synchronous validation cannot guarantee that an HKDF `CryptoKey` will derive successfully;
such failures surface asynchronously as stream errors.

## Options

- `ciphertextSegmentSize` (default 64 KiB, maximum 16 MiB): ciphertext segment size in
  bytes; it must be an integer greater than the derived key size plus 24 (at least 41 for
  a 128-bit key, 57 for a 256-bit key). Plaintext capacity per segment is 16 bytes less (the AES-GCM tag), and the first
  segment holds a header's worth less still. Must match between encryption and decryption.
  Note that for ciphertexts of a single segment or less, a mismatched segment size may
  still decrypt successfully, because the segment size is not authenticated.
- `additionalData`: bytes (`AllowSharedBufferSource` only; strings are not accepted) mixed into the HKDF `info` when deriving the per-stream key
  (it is not AES-GCM AAD, which is always empty in this format, and it is not stored in
  the ciphertext). Decryption must be given the same value; omitting it and passing an
  empty byte string are equivalent. Bind ciphertexts to their context (for example a
  file ID): without it, a ciphertext produced under the same key for different data can
  be substituted undetected. If you serialize several fields into `additionalData`, use a
  length-prefixed or fixed schema so field boundaries cannot be ambiguous
  (`"ab" + "c"` versus `"a" + "bc"`).
- `keyLength`: `128` or `256`; see [Keys](#keys).
- `writableStrategy` / `readableStrategy`: standard queuing strategies.

## Errors

Every decryption failure — tampering, truncation, trailing data, a wrong key, or
mismatched `additionalData` / `ciphertextSegmentSize` — errors the stream with
`DecryptError`. The causes are deliberately not distinguished: they are cryptographically
indistinguishable, and distinguishing them would only give an attacker an oracle.
Plaintext from a segment whose tag does not verify is never emitted, but plaintext from
earlier verified segments may already have flowed downstream (see [Usage](#usage)).

Encryption failures (random generation, key import or derivation, or exceeding the
maximum of 2^32 segments, which errors with `RangeError`) propagate the original error;
no ciphertext segment is emitted for a failed segment. Asynchronous key-preparation
failures on the decrypting side likewise propagate the original error rather than
`DecryptError`, because they are not ciphertext failures.

Invalid arguments throw synchronously from the constructor: `TypeError` for wrong types
(including a wrong-purpose `CryptoKey` or missing Web Crypto capability) and `RangeError`
for out-of-range values (raw key length, `keyLength`, `ciphertextSegmentSize`).

## Format and Tink compatibility

The wire format is the [Tink AES-GCM-HKDF streaming AEAD format](https://developers.google.com/tink/streaming-aead/aes_gcm_hkdf_streaming), restricted to
these fixed parameters, which is the range in which compatibility is claimed:

- No keyset prefix (`ciphertextOffset = 0`); header is
  `headerLength(1 byte) || salt(derivedKeySize bytes) || noncePrefix(7 bytes)`.
- HKDF with SHA-256; `additionalData` is the HKDF `info`; AES-GCM AAD is empty.
- Derived key size 16 or 32 bytes; GCM tag 16 bytes.
- Raw keys are limited to 16 or 32 bytes (Tink also accepts longer main keys).
- `ciphertextSegmentSize` is an out-of-band parameter (not stored in the header) and is
  capped at 16 MiB here.

Tink key management (keysets, proto serialization) is not included; only the ciphertext
format and parameter meanings are compatible. Compatibility is verified against
ciphertexts generated by Google Tink for both derived key sizes (see the package tests).

## Memory and latency

Internal buffering is bounded by a small multiple of `ciphertextSegmentSize`. The output
queue is **not** bounded: a single huge input chunk is split and enqueued segment by
segment within one `transform()` call, so feed large data in reasonably sized chunks
(the defaults of file and network streams are fine). Queuing strategies apply backpressure
between chunks, not within one chunk's expansion.

The final segment is held back until the next input byte or the end of the input decides
whether it is final, so output lags input by up to one segment on both the encrypting and
decrypting sides.

## See Also

- [Google Tink — AES-GCM-HKDF Streaming AEAD](https://developers.google.com/tink/streaming-aead/aes_gcm_hkdf_streaming) (wire format specification)
- [RFC 5869 — HMAC-based Extract-and-Expand Key Derivation Function (HKDF)](https://www.rfc-editor.org/rfc/rfc5869.html)
- [NIST SP 800-38D — Recommendation for Block Cipher Modes of Operation: Galois/Counter Mode (GCM) and GMAC](https://csrc.nist.gov/pubs/sp/800/38/d/final)
- [WHATWG Streams Standard](https://streams.spec.whatwg.org/)
- [W3C Web Cryptography API](https://www.w3.org/TR/WebCryptoAPI/)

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
