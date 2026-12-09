import { describe, expect, it } from "vitest";
import { FilterTransformStream } from "./FilterTransformStream.js";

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

describe("FilterTransformStream", () => {
  it("forwards only chunks matching sync and async predicates", async () => {
    const syncResult = await collect(
      streamFrom([-1, 0, 1, 2, 3]).pipeThrough(new FilterTransformStream(v => v > 0)),
    );
    expect(syncResult).toEqual([1, 2, 3]);

    const asyncResult = await collect(
      streamFrom([1, 2, 3, 4]).pipeThrough(new FilterTransformStream(async v => await Promise.resolve(v % 2 === 0))),
    );
    expect(asyncResult).toEqual([2, 4]);
  });
});
