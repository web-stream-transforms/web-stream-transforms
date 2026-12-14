# Streaming authenticated encryption with truncation detection

This Node.js example encrypts in-memory data segment by segment with `@web-stream-transforms/crypto` (`encrypt` / `decrypt` shorthands, AES-GCM with HKDF-SHA-256 per-stream keys, Tink AES-GCM-HKDF streaming AEAD wire format), decrypts it back, and shows that dropping the tail of the ciphertext is detected with `DecryptError` instead of silently returning partial plaintext as if it were complete.

Input chunk boundaries (333 bytes on encrypt, 777 bytes on decrypt) deliberately do not line up with the 1024-byte ciphertext segments. The example collects ciphertext and plaintext into memory only to compare them; in an application, pipe decrypted output to a temporary sink and commit it only after the stream closes normally, because plaintext is released segment by segment before the whole stream is authenticated.

## Run

```sh
npm install
npm start
```

```text
Plaintext:  4000 bytes
Ciphertext: 4120 bytes (header + segments + tags)
Decrypted output matches the plaintext.
Truncated ciphertext detected with DecryptError.
```
