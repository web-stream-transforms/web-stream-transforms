import {
  DigestMismatchError,
  DigestTransformStream,
  digestStream,
  hmac,
  sha256,
  verify,
} from "@web-stream-transforms/digest";

// Hash a byte stream while it flows through, verify a second copy against
// the digest, and compute an HMAC of the same data.
const encoder = new TextEncoder();
const chunks = ["Hello, ", "Web ", "Streams", "!"].map(text => encoder.encode(text));

function source(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

// Passthrough: bytes flow on unchanged while the digest is computed.
const stream = new DigestTransformStream(sha256());
let received = 0;
await source().pipeThrough(stream).pipeTo(new WritableStream({
  write(chunk) {
    received += chunk.length;
  },
}));
const digestBytes = await stream.digest;
console.log(`Received ${received} bytes`);
console.log(`SHA-256: ${toHex(digestBytes)}`);

// Verify: resolves only if the stream still matches the expected digest.
// Data flows downstream before verification, so write to a temporary sink
// and commit only after this resolves.
await source()
  .pipeThrough(verify(sha256(), digestBytes))
  .pipeTo(new WritableStream());
console.log("Verification passed.");

// A tampered copy errors at end of stream with DigestMismatchError, which
// carries only the algorithm name, never digest values.
const tampered = new Uint8Array(digestBytes);
tampered[0] = (tampered[0] ?? 0) ^ 0xff;
try {
  await source()
    .pipeThrough(verify(sha256(), tampered))
    .pipeTo(new WritableStream());
  throw new Error("Digest mismatch was not detected");
}
catch (error) {
  if (!(error instanceof DigestMismatchError)) {
    throw error;
  }
  console.log(`Mismatch detected for algorithm: ${error.algorithm}`);
}

// HMAC: digestStream() consumes a stream into a digest promise when the
// bytes themselves are not needed.
const key = encoder.encode("example-hmac-key");
const mac = await digestStream(source(), hmac(sha256(), key));
console.log(`HMAC-SHA-256: ${toHex(mac)}`);
