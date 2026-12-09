import { describe, expect, it } from "vitest";
import { BinarySplitTransformStream } from "./BinarySplitTransformStream.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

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

describe("BinarySplitTransformStream", () => {
  it("splits binary streams by single-byte and multi-byte delimiters across chunk boundaries", async () => {
    const lines = await collect(
      streamFrom([new Uint8Array(0), enc.encode("alpha\r"), enc.encode("\nbeta\r\r\ngamma\r\n")]).pipeThrough(
        new BinarySplitTransformStream(enc.encode("\r\n")),
      ),
    );
    expect(lines.map(b => dec.decode(b))).toEqual(["alpha", "beta\r", "gamma"]);

    const withTrailing = await collect(
      streamFrom([enc.encode("one\ntwo")]).pipeThrough(
        new BinarySplitTransformStream(new Uint8Array([0x0a])),
      ),
    );
    expect(withTrailing.map(b => dec.decode(b))).toEqual(["one", "two"]);

    // Mutating a Buffer-like Uint8Array subclass delimiter (where slice() returns a shared view) must not affect splitting
    class SharedSliceUint8Array extends Uint8Array {
      override slice(start?: number, end?: number): this {
        return this.subarray(start, end) as this;
      }
    }
    const bufDelim = new SharedSliceUint8Array([0x2c]); // ','
    const split = new BinarySplitTransformStream(bufDelim);
    bufDelim[0] = 0x3b; // ';'
    const bufOut = await collect(streamFrom([new SharedSliceUint8Array(enc.encode("a,b;c"))]).pipeThrough(split));
    expect(bufOut.map(b => dec.decode(b))).toEqual(["a", "b;c"]);
  });

  it("supports includeDelimiter and maxChunkByteLength enforcement", async () => {
    const kept = await collect(
      streamFrom([enc.encode("a\r\nb\r\n")]).pipeThrough(
        new BinarySplitTransformStream(enc.encode("\r\n"), { includeDelimiter: true, maxChunkByteLength: 3 }),
      ),
    );
    expect(kept.map(b => dec.decode(b))).toEqual(["a\r\n", "b\r\n"]);

    // Record exceeding maxChunkByteLength when delimiter is found
    await expect(
      collect(
        streamFrom([enc.encode("12345\n")]).pipeThrough(
          new BinarySplitTransformStream(enc.encode("\n"), { maxChunkByteLength: 4 }),
        ),
      ),
    ).rejects.toThrow(RangeError);

    // Buffered pending data exceeding maxPending during streaming
    await expect(
      collect(
        streamFrom([enc.encode("123456")]).pipeThrough(
          new BinarySplitTransformStream(enc.encode("\r\n"), { maxChunkByteLength: 4 }),
        ),
      ),
    ).rejects.toThrow(RangeError);

    // Pending tail exceeding maxChunkByteLength on flush (within maxPending during transform)
    await expect(
      collect(
        streamFrom([enc.encode("12345")]).pipeThrough(
          new BinarySplitTransformStream(enc.encode("\r\n"), { maxChunkByteLength: 4 }),
        ),
      ),
    ).rejects.toThrow(RangeError);
  });

  it("rejects empty delimiter and invalid maxChunkByteLength", () => {
    expect(() => new BinarySplitTransformStream(new Uint8Array(0))).toThrow(RangeError);
    expect(() => new BinarySplitTransformStream(new Uint8Array([10]), { maxChunkByteLength: 0 })).toThrow(RangeError);
    expect(() => new BinarySplitTransformStream(new Uint8Array([10]), { maxChunkByteLength: -1 })).toThrow(RangeError);
    expect(() => new BinarySplitTransformStream(new Uint8Array([10]), { maxChunkByteLength: 1.5 })).toThrow(RangeError);
  });
});
