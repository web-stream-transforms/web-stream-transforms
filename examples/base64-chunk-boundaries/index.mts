import { BaseNDecoderStream, base64 } from "@web-stream-transforms/base-n";

const encoded = "SGVsbG8sIFdlYiBTdHJlYW1zIQ==";
const chunkDelayMs = 100;
let nextCharacter = 0;

// Simulate a response body that delivers one character at a time over the network.
const responseBody = new ReadableStream<string>({
  async pull(controller) {
    const character = encoded[nextCharacter];
    if (character === undefined) {
      controller.close();
      return;
    }

    await new Promise(resolve => setTimeout(resolve, chunkDelayMs));
    controller.enqueue(character);
    nextCharacter += 1;
  },
});

const decodedBody = responseBody.pipeThrough(new BaseNDecoderStream(base64()));
const textDecoder = new TextDecoder();
let decodedText = "";

for await (const bytes of decodedBody) {
  const text = textDecoder.decode(bytes, { stream: true });
  decodedText += text;
  console.log(`Decoded so far: ${decodedText}`);
}

decodedText += textDecoder.decode();

console.log(`Encoded input: ${encoded}`);
console.log(`Decoded output: ${decodedText}`);
