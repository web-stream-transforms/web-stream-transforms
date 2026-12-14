import { DecryptError, decrypt, encrypt } from "@web-stream-transforms/crypto";

// Encrypt in-memory data segment by segment, decrypt it back, and show that
// truncating the ciphertext is detected instead of silently accepted.
const key = crypto.getRandomValues(new Uint8Array(32));
const additionalData = new TextEncoder().encode("example-file-id");
const options = { additionalData, ciphertextSegmentSize: 1024 };

const plaintext = new TextEncoder().encode(
  "Hello, Web Streams!\n".repeat(200),
);

function chunked(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.subarray(offset, offset + size));
      offset += size;
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    total += chunk.length;
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

// Arbitrary input chunk boundaries (333 bytes) do not need to line up with
// the 1024-byte ciphertext segments.
const ciphertext = await collect(
  chunked(plaintext, 333).pipeThrough(encrypt(key, options)),
);
console.log(`Plaintext:  ${plaintext.length} bytes`);
console.log(`Ciphertext: ${ciphertext.length} bytes (header + segments + tags)`);

const restored = await collect(
  chunked(ciphertext, 777).pipeThrough(decrypt(key, options)),
);
if (restored.length !== plaintext.length
  || !restored.every((byte, index) => byte === plaintext[index])) {
  throw new Error("Decrypted output does not match the plaintext");
}
console.log("Decrypted output matches the plaintext.");

// Dropping the tail of the ciphertext must be detected: the final segment
// never arrives, so decryption errors instead of returning partial data as
// if it were complete. In an application, decrypt into a temporary sink and
// commit it only after the stream closes normally.
const truncated = ciphertext.subarray(0, ciphertext.length - 10);
try {
  await collect(chunked(truncated, 777).pipeThrough(decrypt(key, options)));
  throw new Error("Truncated ciphertext was not detected");
}
catch (error) {
  if (!(error instanceof DecryptError)) {
    throw error;
  }
  console.log("Truncated ciphertext detected with DecryptError.");
}
