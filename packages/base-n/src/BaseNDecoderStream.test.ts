import { describe, expect, it } from "vitest";
import { BaseNDecoderStream, decode } from "./BaseNDecoderStream.js";
import { BaseNEncoderStream } from "./BaseNEncoderStream.js";
import { base58 } from "./codecs/base58.js";
import { base64 } from "./codecs/base64.js";
import type { BaseNDecoderCodec } from "./types.js";

const textEncoder = new TextEncoder();

function streamFrom<T>(items: readonly T[]): ReadableStream<T> {
  return new ReadableStream<T>({
    start(controller) {
      for (const item of items) {
        controller.enqueue(item);
      }
      controller.close();
    },
  });
}

async function collect<T>(stream: ReadableStream<T>): Promise<T[]> {
  const result: T[] = [];
  for await (const item of stream) {
    result.push(item);
  }
  return result;
}

describe("BaseNDecoderStream", () => {
  it("supports record mode for independent Base58Check records from string and BufferSource inputs", async () => {
    const records = [textEncoder.encode("alpha"), textEncoder.encode("beta"), new Uint8Array([0, 255])];
    const encoded = await collect(
      streamFrom(records).pipeThrough(new BaseNEncoderStream(base58({ check: true }), { mode: "record" })),
    );

    const decoded = await collect(
      streamFrom(encoded).pipeThrough(new BaseNDecoderStream(base58({ check: true }), { mode: "record" })),
    );
    expect(decoded).toEqual(records);

    const decodedFromBytes = await collect(
      streamFrom(encoded.map(s => textEncoder.encode(s))).pipeThrough(
        new BaseNDecoderStream(base58({ check: true }), { mode: "record" }),
      ),
    );
    expect(decodedFromBytes).toEqual(records);
  });

  it("supports custom pluggable decoder codecs", async () => {
    const customCodec: BaseNDecoderCodec = {
      name: "custom-decimal",
      createDecoder() {
        let rem = "";
        return {
          decode(chunk) {
            const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
            rem += text;
            const count = Math.floor(rem.length / 3);
            const out = new Uint8Array(count);
            for (let i = 0; i < count; i += 1) {
              out[i] = Number(rem.slice(i * 3, i * 3 + 3));
            }
            rem = rem.slice(count * 3);
            return out;
          },
          flush() {
            return new Uint8Array(0);
          },
        };
      },
    };

    const decoded = await collect(streamFrom(["005042255"]).pipeThrough(new BaseNDecoderStream(customCodec)));
    expect(decoded).toEqual([new Uint8Array([5, 42, 255])]);
  });

  it("decode() shorthand returns a configured BaseNDecoderStream", async () => {
    expect(decode(base64())).toBeInstanceOf(BaseNDecoderStream);
    const decoded = await collect(
      streamFrom(["Zm9v", "YmFy"]).pipeThrough(decode(base64(), { mode: "record" })),
    );
    expect(decoded).toEqual([textEncoder.encode("foo"), textEncoder.encode("bar")]);
  });

  it("validates stream options", () => {
    expect(() => new BaseNDecoderStream(base64(), { mode: "bad" as "stream" })).toThrow(RangeError);
  });
});
