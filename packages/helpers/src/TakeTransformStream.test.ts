import { describe, expect, it } from "vitest";
import { TakeTransformStream } from "./TakeTransformStream.js";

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

describe("TakeTransformStream", () => {
  it("forwards at most count chunks and handles count = 0", async () => {
    expect(await collect(streamFrom([1, 2, 3, 4]).pipeThrough(new TakeTransformStream(2)))).toEqual([1, 2]);
    expect(await collect(streamFrom([1, 2, 3]).pipeThrough(new TakeTransformStream(0)))).toEqual([]);
  });

  it("rejects invalid count values", () => {
    expect(() => new TakeTransformStream(-1)).toThrow(RangeError);
    expect(() => new TakeTransformStream(1.5)).toThrow(RangeError);
  });
});
