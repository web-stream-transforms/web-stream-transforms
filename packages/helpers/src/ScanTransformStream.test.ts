import { describe, expect, it } from "vitest";
import { ScanTransformStream } from "./ScanTransformStream.js";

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

describe("ScanTransformStream", () => {
  it("accumulates state across chunks with sync and async reducers", async () => {
    const syncResult = await collect(
      streamFrom([1, 2, 3, 4]).pipeThrough(new ScanTransformStream((acc, v) => acc + v, 0)),
    );
    expect(syncResult).toEqual([1, 3, 6, 10]);

    const asyncResult = await collect(
      streamFrom(["a", "b", "c"]).pipeThrough(
        new ScanTransformStream(async (acc, v) => await Promise.resolve(`${acc}${v}`), ""),
      ),
    );
    expect(asyncResult).toEqual(["a", "ab", "abc"]);
  });
});
