# Web Stream Transforms

A monorepo of small, composable utilities for the Web Streams API.

## Packages

- [`@web-stream-transforms/helpers`](./packages/helpers) — generic `TransformStream` utilities such as mapping, filtering, taking, dropping, flat-mapping, scanning, tapping, and chunking.
- [`@web-stream-transforms/binary-helpers`](./packages/binary-helpers) — binary `TransformStream` utilities for fixed-byte-length chunking, byte slicing (`take` / `drop`), and delimiter-based record splitting.
- [`@web-stream-transforms/text-helpers`](./packages/text-helpers) — text `TransformStream` utilities for LF/CRLF line splitting, delimiter splitting, and O(1) streaming joining.
- [`@web-stream-transforms/base-n`](./packages/base-n) — pluggable `TransformStream` codecs for Base16 (Hex), Base32, Base58 / Base58Check, Base64 / Base64URL, and Base85.

## Development

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
npm run test:smoke
```

Packages live under `packages/*` and can be published independently.

## Publishing & Releases

- **Primary registry**: Packages are published to [npm](https://www.npmjs.com/) as the standard registry for consumers (`npm install @web-stream-transforms/<name>`), and mirrored to GitHub Packages.
- **Automated release workflow**: Publishing a GitHub Release triggers `.github/workflows/publish.yml`, which runs `lint`, `typecheck`, `build`, `test:smoke`, and `test`, then stages packages to npm via `npm stage publish --provenance` (requiring manual approval with 2FA via `npm stage approve`) and publishes to GitHub Packages.
- **Manual workflow dispatch**: `.github/workflows/publish.yml` can also be triggered manually from GitHub Actions. `dry_run` defaults to `true` for safety; uncheck it to perform a real publish.
