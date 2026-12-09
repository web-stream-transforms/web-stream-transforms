import { describe, expect, it } from "vitest";
import { TextLineTransformStream } from "./TextLineTransformStream.js";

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

describe("TextLineTransformStream", () => {
  it("splits LF and CRLF lines across arbitrary chunk boundaries", async () => {
    const lines = await collect(
      streamFrom(["", "alpha\r", "\nbeta\n", "gamma\r\ndelta"]).pipeThrough(new TextLineTransformStream()),
    );
    expect(lines).toEqual(["alpha", "beta", "gamma", "delta"]);

    const trailingNewline = await collect(
      streamFrom(["one\n", "two\r\n"]).pipeThrough(new TextLineTransformStream()),
    );
    expect(trailingNewline).toEqual(["one", "two"]);
  });

  it("supports includeLineEnding and maxLineLength enforcement", async () => {
    const kept = await collect(
      streamFrom(["a\r", "\nb\n"]).pipeThrough(
        new TextLineTransformStream({ includeLineEnding: true, maxLineLength: 3 }),
      ),
    );
    expect(kept).toEqual(["a\r\n", "b\n"]);

    // Line exceeding maxLineLength when newline is found
    await expect(
      collect(streamFrom(["12345\n"]).pipeThrough(new TextLineTransformStream({ maxLineLength: 4 }))),
    ).rejects.toThrow(RangeError);

    // Buffered pending data exceeding maxPending during streaming
    await expect(
      collect(streamFrom(["123456"]).pipeThrough(new TextLineTransformStream({ maxLineLength: 4 }))),
    ).rejects.toThrow(RangeError);

    // Pending tail exceeding maxLineLength on flush (length 5 within maxPending=5 during transform)
    await expect(
      collect(streamFrom(["1234\r"]).pipeThrough(new TextLineTransformStream({ maxLineLength: 4 }))),
    ).rejects.toThrow(RangeError);
  });

  it("rejects invalid maxLineLength values", () => {
    expect(() => new TextLineTransformStream({ maxLineLength: 0 })).toThrow(RangeError);
    expect(() => new TextLineTransformStream({ maxLineLength: -1 })).toThrow(RangeError);
    expect(() => new TextLineTransformStream({ maxLineLength: 1.5 })).toThrow(RangeError);
  });
});
