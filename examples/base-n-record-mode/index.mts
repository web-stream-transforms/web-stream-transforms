import { BASE58_ALPHABETS, base58, base64, decode, encode } from "@web-stream-transforms/base-n";
import { line } from "@web-stream-transforms/helpers/text";

// Decode line-delimited Base64 records independently with record mode.
// Unlike the base64-chunk-boundaries example (one continuous Base64 text
// split across chunks), each line here is a complete record with its own
// padding, decoded on its own in O(1) memory.
const records = ["SGVsbG8=", "V2Vi", "U3RyZWFtcyE="];
const text = records.join("\n") + "\n";

// Deliver the text in 5-character chunks so lines split across boundaries;
// line() reassembles them before record-mode decoding sees each record.
let offset = 0;
const textSource = new ReadableStream<string>({
  pull(controller) {
    if (offset >= text.length) {
      controller.close();
      return;
    }
    controller.enqueue(text.slice(offset, offset + 5));
    offset += 5;
  },
});

const decoded = textSource
  .pipeThrough(line({ maxLineLength: 64 * 1024 }))
  .pipeThrough(decode<string>(base64(), { mode: "record" }));

const decoder = new TextDecoder();
for await (const bytes of decoded) {
  console.log(`Record: ${decoder.decode(bytes)}`);
}

// Record mode also fits Base58Check addresses: each chunk is one payload,
// encoded with a checksum, and decoding verifies it. A corrupted record
// errors instead of decoding to wrong bytes.
const payload = new Uint8Array([0, 1, 2, 3, 4, 5]);
const addressChunks: string[] = [];
await new ReadableStream<Uint8Array>({
  start(controller) {
    controller.enqueue(payload);
    controller.close();
  },
}).pipeThrough(encode(base58({ alphabet: BASE58_ALPHABETS.bitcoin, check: true }), { mode: "record" }))
  .pipeTo(new WritableStream({ write(chunk) { addressChunks.push(chunk); } }));
const address = addressChunks.join("");
console.log(`Base58Check record: ${address}`);

async function decodeAddress(text: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  await new ReadableStream<string>({
    start(controller) {
      controller.enqueue(text);
      controller.close();
    },
  }).pipeThrough(decode<string>(base58({ alphabet: BASE58_ALPHABETS.bitcoin, check: true }), { mode: "record" }))
    .pipeTo(new WritableStream({ write(chunk) { parts.push(chunk); } }));
  return parts[0] ?? new Uint8Array();
}
const roundTripped = await decodeAddress(address);
console.log(`Round-trip matches: ${roundTripped.length === payload.length
&& roundTripped.every((byte, index) => byte === payload[index])}`);

const corrupted = address.slice(0, -1) + (address.endsWith("1") ? "2" : "1");
try {
  await decodeAddress(corrupted);
  throw new Error("Corrupted Base58Check record was not detected");
}
catch (error) {
  if (error instanceof Error && error.message.includes("not detected")) {
    throw error;
  }
  console.log("Corrupted Base58Check record rejected.");
}
