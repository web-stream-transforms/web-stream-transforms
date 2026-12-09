import { describe, expect, it } from "vitest";
import { TapTransformStream } from "./TapTransformStream.js";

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

describe("TapTransformStream", () => {
  it("invokes sync and async observers while forwarding chunks unchanged", async () => {
    const syncSeen: number[] = [];
    const syncResult = await collect(
      streamFrom([1, 2, 3]).pipeThrough(new TapTransformStream((v) => {
        syncSeen.push(v);
      })),
    );
    expect(syncResult).toEqual([1, 2, 3]);
    expect(syncSeen).toEqual([1, 2, 3]);

    const asyncSeen: number[] = [];
    const asyncResult = await collect(
      streamFrom([4, 5]).pipeThrough(new TapTransformStream(async (v) => {
        asyncSeen.push(await Promise.resolve(v));
      })),
    );
    expect(asyncResult).toEqual([4, 5]);
    expect(asyncSeen).toEqual([4, 5]);
  });
});
