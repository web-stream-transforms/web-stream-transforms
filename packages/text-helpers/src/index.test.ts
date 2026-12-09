import { describe, expect, it } from "vitest";
import {
  TextJoinTransformStream,
  TextLineTransformStream,
  TextSplitTransformStream,
} from "./index.js";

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

describe("@web-stream-transforms/text-helpers", () => {
  it("composes line splitting, delimiter splitting, and streaming join", async () => {
    const out = await collect(
      streamFrom(["a,b\r", "\nc,d\n"])
        .pipeThrough(new TextLineTransformStream())
        .pipeThrough(new TextJoinTransformStream(","))
        .pipeThrough(new TextSplitTransformStream(",")),
    );
    expect(out).toEqual(["a", "b", "c", "d"]);
  });
});
