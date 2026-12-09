import { describe, expect, it } from "vitest";
import { DropWhileTransformStream } from "./DropWhileTransformStream.js";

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

describe("DropWhileTransformStream", () => {
  it("drops leading chunks while sync or async predicate holds and stops calling predicate afterward", async () => {
    const calls: number[] = [];
    const syncResult = await collect(
      streamFrom([1, 2, 3, 1, 2]).pipeThrough(new DropWhileTransformStream((v) => {
        calls.push(v);
        return v < 3;
      })),
    );
    expect(syncResult).toEqual([3, 1, 2]);
    expect(calls).toEqual([1, 2, 3]);

    const asyncResult = await collect(
      streamFrom([2, 4, 5, 6]).pipeThrough(new DropWhileTransformStream(async v => await Promise.resolve(v % 2 === 0))),
    );
    expect(asyncResult).toEqual([5, 6]);
  });
});
