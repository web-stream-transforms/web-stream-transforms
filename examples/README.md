# Examples

Runnable examples for the `@web-stream-transforms/*` packages. Each example is a
standalone directory with its own `README.md`, `index.mts`, `package.json`, and
`tsconfig.json`, following `base64-chunk-boundaries/`.

| Example | Shows |
| --- | --- |
| [`base64-chunk-boundaries/`](./base64-chunk-boundaries) | Base64 decoding across arbitrary chunk boundaries |
| [`base-n-record-mode/`](./base-n-record-mode) | Line-delimited Base64 records in record mode, plus Base58Check |
| [`crypto-streaming-encryption/`](./crypto-streaming-encryption) | Segment-by-segment encrypt/decrypt, truncation detection |
| [`digest-verify/`](./digest-verify) | SHA-256 passthrough, `verify()` pass/mismatch, HMAC |
| [`helpers-ndjson-pipeline/`](./helpers-ndjson-pipeline) | NDJSON parsing, `partition()`, terminals, `zip` / `concat` |

## CI execution convention

CI executes examples via `npm run test:examples`, and typechecks them via the
root `typecheck` script. Both scripts list examples explicitly in the root
`package.json` — nothing under `examples/` is picked up automatically.

An example may be added to `test:examples` only if it is safe to run
unattended in CI:

- **Headless**: no browser UI, DOM, or display requirement.
- **Self-terminating**: runs to completion on its own; no server that keeps
  listening, no timers or intervals that never end.
- **No interactive input**: does not read from stdin or prompt the user.
- **No network**: does not fetch remote resources; all input is local and
  deterministic.

Examples that do not meet these criteria (browser demos, long-running servers,
interactive tools) are still welcome in this directory. To add one:

1. Do **not** add it to the root `test:examples` script. It will then never run
   in CI, so it cannot hang or fail the build.
2. Add its `tsc -p examples/<name>/tsconfig.json --noEmit` check to the root
   `typecheck` script if it typechecks standalone, so it still cannot rot
   silently. Skip this only if its types genuinely require a browser
   environment that the repo toolchain does not provide, and say so in the
   example's README.
3. State in the example's own README how to run it manually (for example,
   which file to open in a browser, or which command starts the server), and
   note that it is intentionally excluded from `test:examples`.
