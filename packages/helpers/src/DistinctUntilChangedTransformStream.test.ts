import { describe, expect, expectTypeOf, it } from "vitest";
import {
  distinctUntilChanged,
  DistinctUntilChangedTransformStream,
} from "./DistinctUntilChangedTransformStream.js";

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

describe("DistinctUntilChangedTransformStream", () => {
  it("drops adjacent duplicates but forwards later repeats", async () => {
    expect(
      await collect(
        streamFrom([1, 1, 2, 2, 1, 3, 3]).pipeThrough(new DistinctUntilChangedTransformStream()),
      ),
    ).toEqual([1, 2, 1, 3]);
    expect(await collect(streamFrom<number>([]).pipeThrough(distinctUntilChanged()))).toEqual([]);
  });

  it("always forwards the first chunk, including undefined", async () => {
    expect(
      await collect(
        streamFrom([undefined, undefined, 1, undefined]).pipeThrough(distinctUntilChanged()),
      ),
    ).toEqual([undefined, 1, undefined]);
  });

  it("compares keys with SameValueZero equality", async () => {
    const shared = { id: 1 };
    const result = await collect(
      streamFrom([Number.NaN, Number.NaN, 0, -0, shared, shared, { id: 1 }])
        .pipeThrough(distinctUntilChanged()),
    );
    expect(result).toHaveLength(4);
    expect(result[0]).toBeNaN();
    expect(result[1]).toBe(0);
    expect(result[2]).toBe(shared);
    expect(result[3]).toEqual({ id: 1 });
  });

  it("derives keys with a synchronous keySelector receiving the input index", async () => {
    const indexes: number[] = [];
    const result = await collect(
      streamFrom(["a", "b", "cc", "dd", "e"])
        .pipeThrough(distinctUntilChanged((chunk: string, index) => {
          indexes.push(index);
          return chunk.length;
        })),
    );
    expect(result).toEqual(["a", "cc", "e"]);
    expect(indexes).toEqual([0, 1, 2, 3, 4]);
  });

  it("derives keys with an asynchronous keySelector from options", async () => {
    const result = await collect(
      streamFrom([{ id: 1 }, { id: 1 }, { id: 2 }, { id: 1 }])
        .pipeThrough(new DistinctUntilChangedTransformStream({
          keySelector: async (chunk: { id: number }) => Promise.resolve(chunk.id),
          writableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
          readableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
        })),
    );
    expect(result).toEqual([{ id: 1 }, { id: 2 }, { id: 1 }]);
  });

  it("errors the stream when the keySelector throws or rejects", async () => {
    const failure = new Error("key failure");
    await expect(
      collect(streamFrom([1, 2]).pipeThrough(distinctUntilChanged((chunk: number) => {
        if (chunk === 2) {
          throw failure;
        }
        return chunk;
      }))),
    ).rejects.toBe(failure);
    await expect(
      collect(streamFrom([1]).pipeThrough(distinctUntilChanged(async () => Promise.reject(failure)))),
    ).rejects.toBe(failure);
  });

  it("rejects invalid arguments synchronously", () => {
    expect(() => distinctUntilChanged(123 as never)).toThrow(TypeError);
    expect(() => distinctUntilChanged(null as never)).toThrow(TypeError);
    expect(() => distinctUntilChanged({ keySelector: 123 as never })).toThrow(TypeError);
    expect(() => distinctUntilChanged(
      (chunk: number) => chunk,
      { keySelector: (chunk: number) => chunk } as never,
    )).toThrow(TypeError);
  });

  it("accepts a keySelector with options as the second argument", async () => {
    const result = await collect(
      streamFrom(["a", "b", "cc"]).pipeThrough(distinctUntilChanged((chunk: string) => chunk.length, {
        writableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
        readableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
      })),
    );
    expect(result).toEqual(["a", "cc"]);
  });

  it("applies the writable queuing strategy", () => {
    const stream = distinctUntilChanged<number>({
      writableStrategy: new CountQueuingStrategy({ highWaterMark: 3 }),
    });
    expect(stream.writable.getWriter().desiredSize).toBe(3);
  });

  it("forwards chunks before a keySelector error and not the failing chunk", async () => {
    const failure = new Error("key failure");
    const reader = streamFrom([1, 2])
      .pipeThrough(distinctUntilChanged((chunk: number) => {
        if (chunk === 2) {
          throw failure;
        }
        return chunk;
      }))
      .getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    await expect(reader.read()).rejects.toBe(failure);
  });

  it("propagates downstream cancellation and upstream errors", async () => {
    let cancelled: unknown;
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
      },
      cancel(reason) {
        cancelled = reason;
      },
    });
    const reader = source.pipeThrough(distinctUntilChanged()).getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    await reader.cancel("stop");
    expect(cancelled).toBe("stop");

    const failure = new Error("upstream");
    const errored = new ReadableStream<number>({
      start(controller) {
        controller.error(failure);
      },
    });
    await expect(collect(errored.pipeThrough(distinctUntilChanged()))).rejects.toBe(failure);
  });

  it("exposes a shorthand factory returning a DistinctUntilChangedTransformStream", () => {
    expect(distinctUntilChanged()).toBeInstanceOf(DistinctUntilChangedTransformStream);
    expect(distinctUntilChanged((chunk: number) => chunk))
      .toBeInstanceOf(DistinctUntilChangedTransformStream);
    expectTypeOf(distinctUntilChanged<number>())
      .toEqualTypeOf<DistinctUntilChangedTransformStream<number, number>>();
    expectTypeOf(distinctUntilChanged((chunk: string) => chunk.length))
      .toEqualTypeOf<DistinctUntilChangedTransformStream<string, number>>();
  });
});
