import { describe, expect, it } from "vitest";
import { BinaryDropTransformStream } from "./BinaryDropTransformStream.js";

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

describe("BinaryDropTransformStream", () => {
  it("drops leading byteLength bytes across chunk boundaries and forwards the rest", async () => {
    const dropped = await collect(
      streamFrom([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5]), new Uint8Array(0), new Uint8Array([6, 7])]).pipeThrough(
        new BinaryDropTransformStream(3),
      ),
    );
    expect(dropped).toEqual([new Uint8Array([4, 5]), new Uint8Array([6, 7])]);

    const zero = await collect(
      streamFrom([new Uint8Array([1, 2]), new Uint8Array([3])]).pipeThrough(new BinaryDropTransformStream(0)),
    );
    expect(zero).toEqual([new Uint8Array([1, 2]), new Uint8Array([3])]);
  });

  it("rejects invalid byteLength values", () => {
    expect(() => new BinaryDropTransformStream(-1)).toThrow(RangeError);
    expect(() => new BinaryDropTransformStream(1.5)).toThrow(RangeError);
  });
});
