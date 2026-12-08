# @web-stream-transforms/base-n

Composable, tree-shakeable Web Streams `TransformStream` codecs for **Base16 (Hex)**, **Base32**, **Base58 / Base58Check**, **Base64 / Base64URL**, and **Base85 (Ascii85 / Z85 / RFC 1924)**.

## Features

- **Pluggable codec architecture**: only two stream classes (`BaseNEncoderStream` and `BaseNDecoderStream`) paired with tree-shakeable codec factories (`hex`, `base32`, `base58`, `base64`, `base85`) or custom `BaseNCodec` implementations.
- **Zero external runtime dependencies**: built exclusively on the Web Streams API and Web Crypto API (`crypto.subtle.digest` for Base58Check).
- **Chunk-boundary invariant**: fixed-block codecs (`hex`, `base32`, `base64`, `base85`) stream in O(1) memory regardless of how input is split across chunks.
- **Direct byte-stream decoding**: `BaseNDecoderStream` accepts both `string` and `BufferSource` (`Uint8Array` / `ArrayBufferView` / `ArrayBuffer`), so `fetch().body` can be piped directly without an intermediate `TextDecoderStream`.
- **Record mode**: `{ mode: "record" }` encodes or decodes each chunk independently — ideal for streaming sequences of Base58 hashes, keys, or addresses in O(1) memory.

## Requirements

- Node.js 24 or newer for package tooling
- A runtime with the Web Streams API (and Web Crypto API when using `base58({ check: true })`)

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
const encoded = byteStream.pipeThrough(
  new BaseNEncoderStream(base64({ alphabet: "base64url", omitPadding: true })),
);

// Decode Base64 directly from a fetch() Response byte stream (no TextDecoderStream needed)
const decoded = response.body!.pipeThrough(
  new BaseNDecoderStream(base64()),
);

// PEM / MIME line wrapping (64 or 76 characters per line)
const pemBody = byteStream.pipeThrough(
  new BaseNEncoderStream(base64(), { lineLength: 64, lineSeparator: "\n" }),
);

// Base32 (RFC 4648, base32hex, or Crockford)
const crockford = byteStream.pipeThrough(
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
const upperHex = byteStream.pipeThrough(new BaseNEncoderStream(hex({ case: "upper" })));
const ascii85 = byteStream.pipeThrough(new BaseNEncoderStream(base85({ delimiters: true })));
```

## Codecs

| Codec | Block Size | Streaming Memory | Presets / Options |
|-------|------------|------------------|-------------------|
| `hex()` / `base16()` | 1 byte ↔ 2 chars | O(1) | `case: "lower" \| "upper"`, `ignoreWhitespace` |
| `base32()` | 5 bytes ↔ 8 chars | O(1) | `alphabet: "rfc4648" \| "base32hex" \| "crockford" \| string`, `omitPadding`, `lastChunkHandling: "loose" \| "strict"`, `caseInsensitive`, `ignoreWhitespace` |
| `base64()` | 3 bytes ↔ 4 chars | O(1) | `alphabet: "base64" \| "base64url" \| string`, `omitPadding`, `lastChunkHandling: "loose" \| "strict"`, `ignoreWhitespace` |
| `base85()` | 4 bytes ↔ 5 chars | O(1) | `variant: "ascii85" \| "z85" \| "rfc1924"`, `delimiters` (`<~...~>`), `ignoreWhitespace` |
| `base58()` | Whole message (or per-chunk in `mode: "record"`) | O(N) buffered up to `maxBytes` (O(1) in `mode: "record"`) | `alphabet: "bitcoin" \| "ripple" \| "flickr" \| string`, `check` (Base58Check), `maxBytes`, `ignoreWhitespace` |

## Subpath Exports

Individual codec factories can also be imported directly via subpaths:

- `@web-stream-transforms/base-n/hex`
- `@web-stream-transforms/base-n/base32`
- `@web-stream-transforms/base-n/base58`
- `@web-stream-transforms/base-n/base64`
- `@web-stream-transforms/base-n/base85`

## Development

```sh
npm install
npm run lint
npm run typecheck
npm run build
```

## License

MIT
