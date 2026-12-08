import { describe, expect, it } from "vitest";
import {
  ChunkTransformStream,
  DropTransformStream,
  FilterTransformStream,
  FlatMapTransformStream,
  MapTransformStream,
  TakeTransformStream,
} from "@web-stream-transforms/helpers";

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

describe("@web-stream-transforms/helpers", () => {
  it("composes map, filter, take, drop, flatMap, and chunk transforms", async () => {
    const result = await collect(
      streamFrom([-1, 0, 1, 2, 3, 4, 5])
        .pipeThrough(new FilterTransformStream(v => v > 0))
        .pipeThrough(new DropTransformStream(1))
        .pipeThrough(new MapTransformStream(v => v * 10))
        .pipeThrough(new FlatMapTransformStream(v => [v, v + 1]))
        .pipeThrough(new TakeTransformStream(5))
        .pipeThrough(new ChunkTransformStream(2)),
    );

    expect(result).toEqual([[20, 21], [30, 31], [40]]);
  });

  it("handles edge cases for take(0), chunk(flushRemainder: false), and invalid arguments", async () => {
    expect(await collect(streamFrom([1, 2, 3]).pipeThrough(new TakeTransformStream(0)))).toEqual([]);
    expect(
      await collect(streamFrom([1, 2, 3, 4, 5]).pipeThrough(new ChunkTransformStream(2, { flushRemainder: false }))),
    ).toEqual([[1, 2], [3, 4]]);

    expect(() => new TakeTransformStream(-1)).toThrow(RangeError);
    expect(() => new DropTransformStream(-1)).toThrow(RangeError);
    expect(() => new ChunkTransformStream(0)).toThrow(RangeError);
  });
});
