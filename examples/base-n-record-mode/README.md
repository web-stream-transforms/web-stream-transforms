# Line-delimited Base64 records with record mode

This Node.js example decodes line-delimited Base64 records independently using `@web-stream-transforms/base-n` record mode (`{ mode: "record" }`): each line is a complete record with its own padding, decoded on its own in O(1) memory. Text arrives in 5-character chunks, and `line()` from `@web-stream-transforms/helpers/text` reassembles lines before decoding.

This differs from the `base64-chunk-boundaries` example, where one continuous Base64 text is split across stream chunks and the decoder carries the incomplete four-character group between chunks. Record mode is for sequences of independent records (hashes, keys, addresses, per-line payloads), not for one long encoded text. The example ends with a Base58Check record: encoding adds a checksum, decoding verifies it, and a corrupted record is rejected instead of decoding to wrong bytes.

## Run

```sh
npm install
npm start
```

```text
Record: Hello
Record: Web
Record: Streams!
Base58Check record: 1kA3B35AUCmV
Round-trip matches: true
Corrupted Base58Check record rejected.
```
