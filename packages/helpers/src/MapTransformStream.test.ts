import { describe, expect, it } from "vitest";
import { MapTransformStream } from "./MapTransformStream.js";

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

describe("MapTransformStream", () => {
  it("transforms each input chunk with the mapper", async () => {
    const result = await collect(
      streamFrom([1, 2, 3]).pipeThrough(new MapTransformStream(v => v * 10)),
    );
    expect(result).toEqual([10, 20, 30]);
  });
});
