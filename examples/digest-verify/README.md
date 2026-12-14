# Incremental SHA-256, verification, and HMAC

This Node.js example hashes a byte stream while it flows through `DigestTransformStream` from `@web-stream-transforms/digest` (passthrough: bytes are unchanged, the digest is exposed as a promise), verifies a second copy against the digest with `verify()` into a temporary sink committed only on success, shows that a mismatched expected digest errors with `DigestMismatchError` (which carries only the algorithm name, never digest values) and the temporary output is discarded, and computes an HMAC-SHA-256 with `digestStream()` + `hmac()`.

Verification learns the result only at end of stream, after data has already flowed downstream, so in an application write to a temporary sink and commit only after verification resolves.

## Run

```sh
npm install
npm start
```

```text
Received 19 bytes
SHA-256: ad05845b71463c790762f59b1f5037e83903e714b407248276d08146b76cd7c9
Verification passed; committed 19 bytes.
Mismatch detected for algorithm: sha256; temporary output discarded.
HMAC-SHA-256: 026bdf1cb65ef9ae196e7a32ad7ff689eba7f6ddaebdf03942e9fb23dc5bada1
```
