import { describe, expect, it } from "vitest";
import { BaseNEncoderStream, encode } from "./BaseNEncoderStream.js";
import { base58 } from "./codecs/base58.js";
import { base64 } from "./codecs/base64.js";
import { hex } from "./codecs/hex.js";
import type { BaseNEncoderCodec } from "./types.js";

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

describe("BaseNEncoderStream", () => {
  it("supports line wrapping across arbitrary chunk boundaries and in record mode", async () => {
    const data = new Uint8Array(30);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = i * 7;
    }

    const singleChunks = Array.from({ length: data.byteLength }, (_, i) => data.subarray(i, i + 1));
    const wrappedSplit = (await collect(
      streamFrom(singleChunks).pipeThrough(new BaseNEncoderStream(base64(), { lineLength: 10, lineSeparator: "\r\n" })),
    )).join("");
    const wrappedFull = (await collect(
      streamFrom([data]).pipeThrough(new BaseNEncoderStream(base64(), { lineLength: 10, lineSeparator: "\r\n" })),
    )).join("");

    expect(wrappedSplit).toBe(wrappedFull);
    expect(wrappedFull.split("\r\n").every(line => line.length <= 10)).toBe(true);

    // Stream mode wraps trailing bytes emitted during flush()
    const wrappedWithFlushTail = (await collect(
      streamFrom([textEncoder.encode("abcd")]).pipeThrough(new BaseNEncoderStream(base64(), { lineLength: 4 })),
    )).join("");
    expect(wrappedWithFlushTail).toBe("YWJj\nZA==");

    // Record mode with line wrapping resets column per record
    const recordWrapped = await collect(
      streamFrom([textEncoder.encode("foobar"), new Uint8Array(0)]).pipeThrough(
        new BaseNEncoderStream(base64(), { mode: "record", lineLength: 4 }),
      ),
    );
    expect(recordWrapped).toEqual(["Zm9v\nYmFy", ""]);
  });

  it("supports record mode for independent Base58Check records", async () => {
    const records = [textEncoder.encode("alpha"), textEncoder.encode("beta"), new Uint8Array([0, 255])];
    const encoded = await collect(
      streamFrom(records).pipeThrough(new BaseNEncoderStream(base58({ check: true }), { mode: "record" })),
    );
    expect(encoded).toHaveLength(3);
  });

  it("accepts ArrayBuffer, DataView, and Uint8Array BufferSource inputs", async () => {
    const raw = new Uint8Array([99, 0x66, 0x6f, 0x6f, 99]);
    const view = new DataView(raw.buffer, 1, 3);
    const ab = new Uint8Array([0x62, 0x61, 0x72]).buffer;

    const encoded = (await collect(
      streamFrom<BufferSource>([view, ab]).pipeThrough(new BaseNEncoderStream(hex())),
    )).join("");
    expect(encoded).toBe("666f6f626172");
  });

  it("supports custom pluggable encoder codecs", async () => {
    const customCodec: BaseNEncoderCodec = {
      name: "custom-decimal",
      createEncoder() {
        return {
          encode(chunk) {
            return Array.from(chunk, b => b.toString(10).padStart(3, "0")).join("");
          },
          flush() {
            return "";
          },
        };
      },
    };

    const bytes = new Uint8Array([5, 42, 255]);
    const encoded = (await collect(streamFrom([bytes]).pipeThrough(new BaseNEncoderStream(customCodec)))).join("");
    expect(encoded).toBe("005042255");
  });

  it("encode() shorthand returns a configured BaseNEncoderStream", async () => {
    expect(encode(base64())).toBeInstanceOf(BaseNEncoderStream);
    const wrapped = (await collect(
      streamFrom([textEncoder.encode("foobar")]).pipeThrough(encode(base64(), { lineLength: 4 })),
    )).join("");
    expect(wrapped).toBe("Zm9v\nYmFy");
  });

  it("validates stream options", () => {
    expect(() => new BaseNEncoderStream(base64(), { mode: "bad" as "stream" })).toThrow(RangeError);
    expect(() => new BaseNEncoderStream(base64(), { lineLength: 0 })).toThrow(RangeError);
    expect(() => new BaseNEncoderStream(base64(), { lineLength: -5 })).toThrow(RangeError);
  });
});
