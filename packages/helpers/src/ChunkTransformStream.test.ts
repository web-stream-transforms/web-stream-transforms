import { describe, expect, it } from "vitest";
import { ChunkTransformStream } from "./ChunkTransformStream.js";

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

describe("ChunkTransformStream", () => {
  it("groups chunks into fixed-size arrays and respects flushRemainder", async () => {
    expect(
      await collect(streamFrom([1, 2, 3, 4, 5]).pipeThrough(new ChunkTransformStream(2))),
    ).toEqual([[1, 2], [3, 4], [5]]);

    expect(
      await collect(streamFrom([1, 2, 3, 4, 5]).pipeThrough(new ChunkTransformStream(2, { flushRemainder: false }))),
    ).toEqual([[1, 2], [3, 4]]);
  });

  it("rejects invalid size values", () => {
    expect(() => new ChunkTransformStream(0)).toThrow(RangeError);
    expect(() => new ChunkTransformStream(-2)).toThrow(RangeError);
    expect(() => new ChunkTransformStream(1.5)).toThrow(RangeError);
  });
});
