import { describe, expect, it } from "vitest";
import { FlatMapTransformStream } from "./FlatMapTransformStream.js";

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

describe("FlatMapTransformStream", () => {
  it("expands each input chunk from sync and async iterables", async () => {
    const syncResult = await collect(
      streamFrom([1, 2]).pipeThrough(new FlatMapTransformStream(v => [v, v * 10])),
    );
    expect(syncResult).toEqual([1, 10, 2, 20]);

    const asyncResult = await collect(
      streamFrom([1, 2]).pipeThrough(new FlatMapTransformStream(async function* (v) {
        yield await Promise.resolve(v);
        yield v + 100;
      })),
    );
    expect(asyncResult).toEqual([1, 101, 2, 102]);
  });
});
