# @web-stream-transforms/base-n

Composable, tree-shakeable Web Streams `TransformStream` codecs for **Base16 (Hex)**, **Base32**, **Base58 / Base58Check**, **Base64 / Base64URL**, and **Base85 (Ascii85 / Z85 / RFC 1924 alphabet)**.

## Features

- **Pluggable codec architecture**: only two stream classes (`BaseNEncoderStream` and `BaseNDecoderStream`) paired with tree-shakeable codec factories (`hex`, `base32`, `base58`, `base64`, `base85`) or custom `BaseNCodec` implementations.
- **Zero external runtime dependencies**: built exclusively on the Web Streams API and Web Crypto API (`crypto.subtle.digest` for Base58Check).
- **Chunk-boundary invariant**: fixed-block codecs (`hex`, `base32`, `base64`, `base85`) stream in O(1) memory regardless of how input is split across chunks.
- **Direct byte-stream decoding**: `BaseNDecoderStream` accepts both `string` and `AllowSharedBufferSource` (`Uint8Array` / `ArrayBufferView` / `ArrayBuffer` / `SharedArrayBuffer`), so `fetch().body` can be piped directly without an intermediate `TextDecoderStream`.
- **Record mode**: `{ mode: "record" }` encodes or decodes each chunk independently — ideal for streaming sequences of Base58 hashes, keys, or addresses in O(1) memory.

## Requirements

- **Runtime**: Any JavaScript runtime with the Web Streams API (and Web Crypto API `crypto.subtle.digest` when using `base58({ check: true })`).
- **Node.js**: Node.js 24 or newer is declared in `engines` for package tooling and native CommonJS `require()` support for ESM packages.

## Install

```sh
npm install @web-stream-transforms/base-n
```

## Usage

```ts
import {
  BASE58_ALPHABETS,
  BaseNDecoderStream,
  BaseNEncoderStream,
  base32,
  base58,
  base64,
  base85,
  hex,
} from "@web-stream-transforms/base-n";

// Base64URL without padding
const encoded = encodedByteStream.pipeThrough(
  new BaseNEncoderStream(base64({ alphabet: "base64url", omitPadding: true })),
);

// Decode Base64 directly from a fetch() Response byte stream (no TextDecoderStream needed)
const decoded = response.body!.pipeThrough(
  new BaseNDecoderStream(base64()),
);

// PEM / MIME line wrapping (64 or 76 characters per line)
const pemBody = pemByteStream.pipeThrough(
  new BaseNEncoderStream(base64(), { lineLength: 64, lineSeparator: "\n" }),
);

// Base32 (RFC 4648, base32hex, or Crockford)
const crockford = crockfordByteStream.pipeThrough(
  new BaseNEncoderStream(base32({ alphabet: "crockford" })),
);

// Base58Check (Bitcoin / Ripple / Flickr) in per-chunk record mode
const addresses = payloadStream.pipeThrough(
  new BaseNEncoderStream(
    base58({ alphabet: BASE58_ALPHABETS.bitcoin, check: true }),
    { mode: "record" },
  ),
);

// Hex (Base16) & Base85 (Ascii85 / Z85 / RFC 1924)
const upperHex = hexByteStream.pipeThrough(new BaseNEncoderStream(hex({ case: "upper" })));
const ascii85 = ascii85ByteStream.pipeThrough(new BaseNEncoderStream(base85({ delimiters: true })));
```

### Shorthand factories

The root `encode()` / `decode()` factories are shorthand for the two stream classes, for any codec (including custom codecs):

```ts
import { base64, decode, encode } from "@web-stream-transforms/base-n";

const shorthandEncoded = shorthandByteStream.pipeThrough(encode(base64(), { lineLength: 64 }));
// Record mode treats each chunk as one complete record, so the input must
// already be framed (here: one Base64 string per chunk).
const shorthandDecoded = base64RecordStream.pipeThrough(decode<string>(base64(), { mode: "record" }));
```

Each codec subpath also provides `encode()` / `decode()` that take codec options and stream options together in one call, so you do not need to remember which option belongs to which factory:

```ts
import { decode, encode } from "@web-stream-transforms/base-n/base64";

// `omitPadding` is a codec option and `lineLength` is a stream option,
// merged into a single options object here.
const codecEncoded = codecByteStream.pipeThrough(encode({ omitPadding: true, lineLength: 64 }));
const codecDecoded = codecRecordStream.pipeThrough(decode<string>({ mode: "record" }));
```

## Codecs

| Codec | Block Size | Streaming Memory | Presets / Options |
|-------|------------|------------------|-------------------|
| `hex()` / `base16()` | 1 byte ↔ 2 chars | O(1) | `case: "lower" \| "upper"`, `ignoreWhitespace` |
| `base32()` | 5 bytes ↔ 8 chars | O(1) | `alphabet: "rfc4648" \| "base32hex" \| "crockford" \| string`, `omitPadding`, `lastChunkHandling: "loose" \| "strict"`, `caseInsensitive`, `ignoreWhitespace` |
| `base64()` | 3 bytes ↔ 4 chars | O(1) | `alphabet: "base64" \| "base64url" \| string`, `omitPadding`, `lastChunkHandling: "loose" \| "strict"`, `ignoreWhitespace` |
| `base85()` | 4 bytes ↔ 5 chars | O(1) | `variant: "ascii85" \| "z85" \| "rfc1924"`, `delimiters` (`<~...~>`), `ignoreWhitespace` |
| `base58()` | Whole message (or per-chunk in `mode: "record"`) | O(N) buffered up to `maxBytes` (O(1) in `mode: "record"`) | `alphabet: "bitcoin" \| "ripple" \| "flickr" \| string`, `check` (Base58Check), `maxBytes`, `ignoreWhitespace` |

## Specifications & Decoding Semantics

- **Base16 / Hex** (RFC 4648 §8): Case-insensitive decoding; configurable `lower` or `upper` encoding. Odd trailing hex digit throws `SyntaxError`.
- **Base32** (RFC 4648 §6, §7 `base32hex`, Crockford Base32): Supports `omitPadding`, `caseInsensitive`, and `lastChunkHandling: "loose" | "strict"`. In `"strict"` mode, missing required padding or non-zero trailing pad bits throw `SyntaxError`.
- **Base64 / Base64URL** (RFC 4648 §4, §5): Supports `omitPadding` and `lastChunkHandling: "loose" | "strict"`. In `"strict"` mode, unpadded tails or non-zero overflow bits throw `SyntaxError`.
- **Base58 / Base58Check**: Presets for Bitcoin, Ripple, and Flickr alphabets. `check: true` appends/verifies a 4-byte double SHA-256 checksum (throwing `SyntaxError` on mismatch). Stream mode buffers up to `maxBytes` (default 1 MiB, throwing `RangeError` if exceeded); use `{ mode: "record" }` for O(1) per-chunk streaming. Note that `mode: "record"` treats each incoming chunk as one complete record — when reading from streams with arbitrary chunk boundaries (such as `fetch().body`), frame records (e.g., by line) before piping into `BaseNDecoderStream`.
- **Base85**:
  - `variant: "ascii85"`: Adobe Ascii85 (`z` shorthand for 4 zero bytes, optional `<~...~>` delimiters).
  - `variant: "z85"`: ZeroMQ Z85. Input chunks may be split across arbitrary boundaries during streaming, but total length must be a multiple of 4 bytes when encoding (`RangeError` on flush) and a multiple of 5 characters when decoding (`SyntaxError` on flush).
  - `variant: "rfc1924"`: Uses the RFC 1924 alphabet with 4-byte block encoding (compatible with Python `base64.b85encode` and Git binary diffs), **not** RFC 1924 §4's whole-128-bit IPv6 integer encoding.
- **Whitespace & Errors**: `ignoreWhitespace` skips ASCII whitespace (` `, `\t`, `\n`, `\f`, `\r`) during decoding. Malformed encoded input throws `SyntaxError`; invalid stream/codec options throw `RangeError`; non-`AllowSharedBufferSource` encoder inputs throw `TypeError`.

## Subpath Exports

Individual codec factories can also be imported directly via subpaths. Each subpath also exports its codec-specific `encode()` / `decode()` shorthand and the merged `*EncodeOptions` / `*DecodeOptions` types (for example `Base64EncodeOptions`):

- `@web-stream-transforms/base-n/hex`
- `@web-stream-transforms/base-n/base32`
- `@web-stream-transforms/base-n/base58`
- `@web-stream-transforms/base-n/base64`
- `@web-stream-transforms/base-n/base85`

## See Also

- [RFC 4648 — The Base16, Base32, and Base64 Data Encodings](https://www.rfc-editor.org/rfc/rfc4648.html) (Base16 / Hex, Base32, `base32hex`, Base64, Base64URL)
- [Crockford's Base32 Encoding](https://www.crockford.com/base32.html)
- [IETF `draft-msporny-base58` — The Base58 Encoding Scheme](https://datatracker.ietf.org/doc/html/draft-msporny-base58)
- [Bitcoin Wiki — Base58Check encoding](https://en.bitcoin.it/wiki/Base58Check_encoding)
- [ZeroMQ RFC 32 — Z85 (ZeroMQ Base-85 Encoding Algorithm)](https://rfc.zeromq.org/spec/32/)
- [RFC 1924 — A Compact Representation of IPv6 Addresses](https://www.rfc-editor.org/rfc/rfc1924.html) (alphabet reference for `variant: "rfc1924"`; 4-byte block encoding matches Python's [`base64.b85encode`](https://docs.python.org/3/library/base64.html#base64.b85encode))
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
