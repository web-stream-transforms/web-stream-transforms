import { describe, expect, it } from "vitest";
import { BinaryTakeTransformStream } from "./BinaryTakeTransformStream.js";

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

describe("BinaryTakeTransformStream", () => {
  it("forwards up to byteLength bytes across chunk boundaries and terminates", async () => {
    const sliced = await collect(
      streamFrom([new Uint8Array(0), new Uint8Array([1, 2]), new Uint8Array([3, 4, 5]), new Uint8Array([6])]).pipeThrough(
        new BinaryTakeTransformStream(4),
      ),
    );
    expect(sliced).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4])]);

    const exact = await collect(
      streamFrom([new Uint8Array([1, 2]), new Uint8Array([3, 4]), new Uint8Array([5])]).pipeThrough(
        new BinaryTakeTransformStream(4),
      ),
    );
    expect(exact).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4])]);

    const zero = await collect(
      streamFrom([new Uint8Array([1, 2, 3])]).pipeThrough(new BinaryTakeTransformStream(0)),
    );
    expect(zero).toEqual([]);
  });

  it("rejects invalid byteLength values", () => {
    expect(() => new BinaryTakeTransformStream(-1)).toThrow(RangeError);
    expect(() => new BinaryTakeTransformStream(2.5)).toThrow(RangeError);
  });
});
