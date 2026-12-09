import { describe, expect, it } from "vitest";
import { DropTransformStream } from "./DropTransformStream.js";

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

describe("DropTransformStream", () => {
  it("skips the first count chunks and forwards the rest", async () => {
    expect(await collect(streamFrom([1, 2, 3, 4]).pipeThrough(new DropTransformStream(2)))).toEqual([3, 4]);
    expect(await collect(streamFrom([1, 2, 3]).pipeThrough(new DropTransformStream(0)))).toEqual([1, 2, 3]);
  });

  it("rejects invalid count values", () => {
    expect(() => new DropTransformStream(-1)).toThrow(RangeError);
    expect(() => new DropTransformStream(1.5)).toThrow(RangeError);
  });
});
