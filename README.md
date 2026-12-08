# Web Stream Transforms

A monorepo of small, composable utilities for the Web Streams API.

## Packages

- [`@web-stream-transforms/helpers`](./packages/helpers) — generic `TransformStream` utilities such as mapping, filtering, taking, dropping, flat-mapping, and chunking.
- [`@web-stream-transforms/base-n`](./packages/base-n) — pluggable `TransformStream` codecs for Base16 (Hex), Base32, Base58 / Base58Check, Base64 / Base64URL, and Base85.

## Development

```sh
npm install
npm run lint
npm run typecheck
npm run build
```

Packages live under `packages/*` and can be published independently.
