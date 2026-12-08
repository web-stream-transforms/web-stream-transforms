import { describe, expect, it } from "vitest";
import {
  BaseNDecoderStream,
  BaseNEncoderStream,
  base32,
  base58,
  base64,
  base85,
  hex,
} from "@web-stream-transforms/base-n";
import type { BaseNCodec } from "@web-stream-transforms/base-n";
import { hex as subHex } from "@web-stream-transforms/base-n/hex";
import { base32 as subBase32 } from "@web-stream-transforms/base-n/base32";
import { base58 as subBase58 } from "@web-stream-transforms/base-n/base58";
import { base64 as subBase64 } from "@web-stream-transforms/base-n/base64";
import { base85 as subBase85 } from "@web-stream-transforms/base-n/base85";
import { concatTwoBytes, toUint8Array, validateAsciiAlphabet } from "./utils.js";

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

describe("@web-stream-transforms/base-n streams and utilities", () => {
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

    const decoded = await collect(
      streamFrom(encoded).pipeThrough(new BaseNDecoderStream(base58({ check: true }), { mode: "record" })),
    );
    expect(decoded).toEqual(records);

    // Record mode also accepts BufferSource chunks on decoder
    const decodedFromBytes = await collect(
      streamFrom(encoded.map(s => textEncoder.encode(s))).pipeThrough(
        new BaseNDecoderStream(base58({ check: true }), { mode: "record" }),
      ),
    );
    expect(decodedFromBytes).toEqual(records);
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

  it("supports custom pluggable codecs and subpath exports", async () => {
    const customCodec: BaseNCodec = {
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

    const bytes = new Uint8Array([5, 42, 255]);
    const encoded = (await collect(streamFrom([bytes]).pipeThrough(new BaseNEncoderStream(customCodec)))).join("");
    expect(encoded).toBe("005042255");
    const decoded = await collect(streamFrom([encoded]).pipeThrough(new BaseNDecoderStream(customCodec)));
    expect(decoded).toEqual([bytes]);

    // Subpath exports match top-level factories
    expect(subHex().name).toBe(hex().name);
    expect(subBase32().name).toBe(base32().name);
    expect(subBase58().name).toBe(base58().name);
    expect(subBase64().name).toBe(base64().name);
    expect(subBase85().name).toBe(base85().name);
  });

  it("validates stream options and internal utility edge cases", () => {
    expect(() => new BaseNEncoderStream(base64(), { mode: "bad" as "stream" })).toThrow(RangeError);
    expect(() => new BaseNDecoderStream(base64(), { mode: "bad" as "stream" })).toThrow(RangeError);
    expect(() => new BaseNEncoderStream(base64(), { lineLength: 0 })).toThrow(RangeError);
    expect(() => new BaseNEncoderStream(base64(), { lineLength: -5 })).toThrow(RangeError);

    expect(() => toUint8Array("not-a-buffer" as unknown as BufferSource)).toThrow(TypeError);
    expect(concatTwoBytes(new Uint8Array([1]), new Uint8Array([2]))).toEqual(new Uint8Array([1, 2]));
    expect(concatTwoBytes(new Uint8Array(0), new Uint8Array([2]))).toEqual(new Uint8Array([2]));
    expect(concatTwoBytes(new Uint8Array([1]), new Uint8Array(0))).toEqual(new Uint8Array([1]));

    expect(() => validateAsciiAlphabet("ab", 3, "Test")).toThrow(RangeError);
    expect(() => validateAsciiAlphabet("a\u0080", 2, "Test")).toThrow(RangeError);
    expect(() => validateAsciiAlphabet("a=", 2, "Test", "=")).toThrow(RangeError);
    expect(() => validateAsciiAlphabet("aa", 2, "Test")).toThrow(RangeError);
  });
});
