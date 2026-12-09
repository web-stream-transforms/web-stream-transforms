import { describe, expect, it } from "vitest";
import { TextSplitTransformStream } from "./TextSplitTransformStream.js";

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

describe("TextSplitTransformStream", () => {
  it("splits text streams by single-char and multi-char delimiters across chunk boundaries", async () => {
    const records = await collect(
      streamFrom(["", "alpha:", ":beta::", "gamma"]).pipeThrough(new TextSplitTransformStream("::")),
    );
    expect(records).toEqual(["alpha", "beta", "gamma"]);

    const trailingDelim = await collect(
      streamFrom(["a,b,"]).pipeThrough(new TextSplitTransformStream(",")),
    );
    expect(trailingDelim).toEqual(["a", "b"]);
  });

  it("supports includeDelimiter and maxChunkLength enforcement", async () => {
    const kept = await collect(
      streamFrom(["a::b::"]).pipeThrough(
        new TextSplitTransformStream("::", { includeDelimiter: true, maxChunkLength: 3 }),
      ),
    );
    expect(kept).toEqual(["a::", "b::"]);

    // Record exceeding maxChunkLength when delimiter is found
    await expect(
      collect(streamFrom(["12345,"]).pipeThrough(new TextSplitTransformStream(",", { maxChunkLength: 4 }))),
    ).rejects.toThrow(RangeError);

    // Buffered pending data exceeding maxPending during streaming
    await expect(
      collect(streamFrom(["123456"]).pipeThrough(new TextSplitTransformStream("::", { maxChunkLength: 4 }))),
    ).rejects.toThrow(RangeError);

    // Pending tail exceeding maxChunkLength on flush
    await expect(
      collect(streamFrom(["12345"]).pipeThrough(new TextSplitTransformStream("::", { maxChunkLength: 4 }))),
    ).rejects.toThrow(RangeError);
  });

  it("rejects empty delimiter and invalid maxChunkLength values", () => {
    expect(() => new TextSplitTransformStream("")).toThrow(RangeError);
    expect(() => new TextSplitTransformStream(",", { maxChunkLength: 0 })).toThrow(RangeError);
    expect(() => new TextSplitTransformStream(",", { maxChunkLength: -1 })).toThrow(RangeError);
    expect(() => new TextSplitTransformStream(",", { maxChunkLength: 1.5 })).toThrow(RangeError);
  });
});
