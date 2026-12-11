import { describe, expect, expectTypeOf, it } from "vitest";
import { slidingWindow, SlidingWindowTransformStream } from "./SlidingWindowTransformStream.js";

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

describe("SlidingWindowTransformStream", () => {
  it("emits overlapping full windows with the default step of 1", async () => {
    expect(
      await collect(streamFrom([1, 2, 3, 4]).pipeThrough(new SlidingWindowTransformStream(3))),
    ).toEqual([[1, 2, 3], [2, 3, 4]]);
    expect(await collect(streamFrom([1, 2]).pipeThrough(slidingWindow(1)))).toEqual([[1], [2]]);
  });

  it("advances window starts by step", async () => {
    expect(
      await collect(streamFrom([1, 2, 3, 4, 5, 6]).pipeThrough(slidingWindow(3, { step: 2 }))),
    ).toEqual([[1, 2, 3], [3, 4, 5]]);
    expect(
      await collect(streamFrom([1, 2, 3, 4, 5]).pipeThrough(slidingWindow(2, { step: 2 }))),
    ).toEqual([[1, 2], [3, 4]]);
  });

  it("skips chunks between windows when step exceeds size", async () => {
    expect(
      await collect(
        streamFrom([1, 2, 3, 4, 5, 6, 7, 8]).pipeThrough(slidingWindow(2, { step: 4 })),
      ),
    ).toEqual([[1, 2], [5, 6]]);
  });

  it("never emits a trailing partial window", async () => {
    expect(await collect(streamFrom([1, 2]).pipeThrough(slidingWindow(3)))).toEqual([]);
    expect(await collect(streamFrom<number>([]).pipeThrough(slidingWindow(3)))).toEqual([]);
    expect(
      await collect(streamFrom([1, 2, 3, 4]).pipeThrough(slidingWindow(3, { step: 3 }))),
    ).toEqual([[1, 2, 3]]);
  });

  it("emits a fresh array per window while keeping element references", async () => {
    const first = { id: 1 };
    const second = { id: 2 };
    const third = { id: 3 };
    const result = await collect(
      streamFrom([first, second, third]).pipeThrough(slidingWindow(2)),
    );
    expect(result).toHaveLength(2);
    expect(result[0]).not.toBe(result[1]);
    expect(result[0]?.[0]).toBe(first);
    expect(result[0]?.[1]).toBe(second);
    expect(result[1]?.[0]).toBe(second);
    expect(result[1]?.[1]).toBe(third);
    result[0]?.push(third);
    expect(result[1]).toEqual([second, third]);
  });

  it("forwards queuing strategies from options", async () => {
    const result = await collect(
      streamFrom([1, 2, 3]).pipeThrough(slidingWindow(2, {
        writableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
        readableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
      })),
    );
    expect(result).toEqual([[1, 2], [2, 3]]);
  });

  it("rejects invalid size, step, and options synchronously", () => {
    expect(() => slidingWindow(0)).toThrow(RangeError);
    expect(() => slidingWindow(-2)).toThrow(RangeError);
    expect(() => slidingWindow(1.5)).toThrow(RangeError);
    expect(() => slidingWindow(Number.NaN)).toThrow(RangeError);
    expect(() => slidingWindow(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => slidingWindow("3" as never)).toThrow(TypeError);
    expect(() => slidingWindow(2, { step: 0 })).toThrow(RangeError);
    expect(() => slidingWindow(2, { step: -1 })).toThrow(RangeError);
    expect(() => slidingWindow(2, { step: 1.5 })).toThrow(RangeError);
    expect(() => slidingWindow(2, { step: "1" as never })).toThrow(TypeError);
    expect(() => slidingWindow(2, { step: null as never })).toThrow(TypeError);
    expect(() => slidingWindow(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    expect(() => slidingWindow(2, { step: Number.MAX_SAFE_INTEGER + 1 })).toThrow(RangeError);
    expect(() => slidingWindow(2, null as never)).toThrow(TypeError);
    expect(() => slidingWindow(2, [] as never)).toThrow(TypeError);
  });

  it("applies the writable queuing strategy", () => {
    const stream = slidingWindow<number>(2, {
      writableStrategy: new CountQueuingStrategy({ highWaterMark: 3 }),
    });
    expect(stream.writable.getWriter().desiredSize).toBe(3);
  });

  it("discards a partial window after a skipped region at stream end", async () => {
    expect(
      await collect(streamFrom([1, 2, 3, 4, 5]).pipeThrough(slidingWindow(2, { step: 4 }))),
    ).toEqual([[1, 2]]);
  });

  it("is unaffected by mutating an emitted window mid-stream", async () => {
    const reader = streamFrom([1, 2, 3]).pipeThrough(slidingWindow(2)).getReader();
    const first = await reader.read();
    expect(first).toEqual({ done: false, value: [1, 2] });
    first.value?.push(99);
    await expect(reader.read()).resolves.toEqual({ done: false, value: [2, 3] });
    await expect(reader.read()).resolves.toEqual({ done: true, value: undefined });
  });

  it("propagates downstream cancellation and upstream errors", async () => {
    let cancelled: unknown;
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
        controller.enqueue(2);
      },
      cancel(reason) {
        cancelled = reason;
      },
    });
    const reader = source.pipeThrough(slidingWindow(2)).getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: [1, 2] });
    await reader.cancel("stop");
    expect(cancelled).toBe("stop");

    const failure = new Error("upstream");
    const errored = new ReadableStream<number>({
      start(controller) {
        controller.error(failure);
      },
    });
    await expect(collect(errored.pipeThrough(slidingWindow(2)))).rejects.toBe(failure);
  });

  it("exposes a shorthand factory returning a SlidingWindowTransformStream", () => {
    expect(slidingWindow(2)).toBeInstanceOf(SlidingWindowTransformStream);
    expectTypeOf(slidingWindow<number>(2)).toEqualTypeOf<SlidingWindowTransformStream<number>>();
  });
});
