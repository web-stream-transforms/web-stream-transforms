import { describe, expect, it } from "vitest";
import { TakeWhileTransformStream } from "./TakeWhileTransformStream.js";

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

describe("TakeWhileTransformStream", () => {
  it("forwards chunks while sync or async predicate holds and then terminates", async () => {
    const syncResult = await collect(
      streamFrom([1, 2, 3, 1, 2]).pipeThrough(new TakeWhileTransformStream(v => v < 3)),
    );
    expect(syncResult).toEqual([1, 2]);

    const asyncResult = await collect(
      streamFrom([2, 4, 5, 6]).pipeThrough(new TakeWhileTransformStream(async v => await Promise.resolve(v % 2 === 0))),
    );
    expect(asyncResult).toEqual([2, 4]);

    const emptyResult = await collect(
      streamFrom([5, 1, 2]).pipeThrough(new TakeWhileTransformStream(v => v < 3)),
    );
    expect(emptyResult).toEqual([]);
  });
});
