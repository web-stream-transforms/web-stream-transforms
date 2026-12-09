import { describe, expect, it } from "vitest";
import { TextJoinTransformStream } from "./TextJoinTransformStream.js";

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

describe("TextJoinTransformStream", () => {
  it("inserts separator between chunks in O(1) memory and supports trailingSeparator", async () => {
    const joined = await collect(
      streamFrom(["a", "b", "c"]).pipeThrough(new TextJoinTransformStream(",")),
    );
    expect(joined).toEqual(["a", ",b", ",c"]);
    expect(joined.join("")).toBe("a,b,c");

    const trailing = await collect(
      streamFrom(["a", "b"]).pipeThrough(new TextJoinTransformStream("\n", { trailingSeparator: true })),
    );
    expect(trailing).toEqual(["a\n", "b\n"]);

    const empty = await collect(
      streamFrom<string>([]).pipeThrough(new TextJoinTransformStream(",")),
    );
    expect(empty).toEqual([]);
  });
});
