import { describe, expect, it } from "vitest";
import { BinaryChunkTransformStream } from "./BinaryChunkTransformStream.js";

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

describe("BinaryChunkTransformStream", () => {
  it("re-chunks arbitrary binary input boundaries into fixed-length chunks", async () => {
    const input = [
      new Uint8Array([1, 2]),
      new Uint8Array([3]),
      new Uint8Array([4, 5, 6, 7, 8, 9, 10]),
    ];

    const result = await collect(
      streamFrom(input).pipeThrough(new BinaryChunkTransformStream(4)),
    );
    expect(result).toEqual([
      new Uint8Array([1, 2, 3, 4]),
      new Uint8Array([5, 6, 7, 8]),
      new Uint8Array([9, 10]),
    ]);
  });

  it("handles exact multiples, flushRemainder: false, and BufferSource views", async () => {
    const exact = await collect(
      streamFrom([new Uint8Array([1, 2]), new Uint8Array([3, 4])]).pipeThrough(new BinaryChunkTransformStream(2)),
    );
    expect(exact).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4])]);

    const dropped = await collect(
      streamFrom([new Uint8Array([1, 2, 3, 4, 5])]).pipeThrough(
        new BinaryChunkTransformStream(2, { flushRemainder: false }),
      ),
    );
    expect(dropped).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4])]);

    const view = new DataView(new Uint8Array([0, 10, 20, 30, 0]).buffer, 1, 3);
    const fromView = await collect(
      streamFrom<BufferSource>([view]).pipeThrough(new BinaryChunkTransformStream(2)),
    );
    expect(fromView).toEqual([new Uint8Array([10, 20]), new Uint8Array([30])]);

    // Mutating a Buffer-like Uint8Array subclass (where slice() returns a shared view) must not corrupt queued output
    class SharedSliceUint8Array extends Uint8Array {
      override slice(start?: number, end?: number): this {
        return this.subarray(start, end) as this;
      }
    }
    const bufInput = new SharedSliceUint8Array([0x61, 0x62, 0x63, 0x64]);
    const chunkStream = new BinaryChunkTransformStream(2);
    const writer = chunkStream.writable.getWriter();
    const reader = chunkStream.readable.getReader();
    const writePromise = writer.write(bufInput);
    const first = await reader.read();
    await writePromise;
    bufInput.fill(0x78); // 'x'
    const second = await reader.read();
    expect(first.value).toEqual(new Uint8Array([0x61, 0x62]));
    expect(second.value).toEqual(new Uint8Array([0x63, 0x64]));
    await reader.cancel();
  });

  it("rejects invalid byteLength values", () => {
    expect(() => new BinaryChunkTransformStream(0)).toThrow(RangeError);
    expect(() => new BinaryChunkTransformStream(-1)).toThrow(RangeError);
    expect(() => new BinaryChunkTransformStream(1.5)).toThrow(RangeError);
  });
});
