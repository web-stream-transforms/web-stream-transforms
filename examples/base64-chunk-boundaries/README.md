# Base64 decoding across stream chunk boundaries

This small Node.js example simulates a response body that delivers Base64 text one character at a time, with a short delay between chunks. Since Base64 encodes data in four-character groups, those stream chunks do not line up with decoding boundaries. `BaseNDecoderStream` keeps the incomplete group and continues decoding when the next chunk arrives. The example prints decoded text as output chunks become available.

The example also collects the decoded result into a string for display. In an application, pipe the decoded byte stream directly to its next consumer to avoid buffering the complete result. The delay is only there to make the incremental behavior visible; it does not measure performance.

## Run

```sh
npm install
npm start
```

The output arrives incrementally, followed by a final summary:

```text
Decoded so far: Hel
Decoded so far: Hello, 
Decoded so far: Hello, We
Decoded so far: Hello, Web S
Decoded so far: Hello, Web Stre
Decoded so far: Hello, Web Streams
Decoded so far: Hello, Web Streams!
Encoded input: SGVsbG8sIFdlYiBTdHJlYW1zIQ==
Decoded output: Hello, Web Streams!
```
