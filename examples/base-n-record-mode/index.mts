import { base64, decode } from "@web-stream-transforms/base-n";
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
