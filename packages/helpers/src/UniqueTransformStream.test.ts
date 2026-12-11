import { describe, expect, expectTypeOf, it } from "vitest";
import { unique, UniqueTransformStream } from "./UniqueTransformStream.js";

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

describe("UniqueTransformStream", () => {
  it("forwards only the first chunk for each distinct value", async () => {
    expect(
      await collect(streamFrom([1, 2, 1, 3, 2, 1]).pipeThrough(new UniqueTransformStream())),
    ).toEqual([1, 2, 3]);
    expect(await collect(streamFrom<number>([]).pipeThrough(unique()))).toEqual([]);
  });

  it("compares keys with SameValueZero equality", async () => {
    const shared = { id: 1 };
    const result = await collect(
      streamFrom([Number.NaN, Number.NaN, 0, -0, undefined, undefined, shared, shared, { id: 1 }])
        .pipeThrough(unique()),
    );
    expect(result).toHaveLength(5);
    expect(result[0]).toBeNaN();
    expect(result[1]).toBe(0);
    expect(result[2]).toBeUndefined();
    expect(result[3]).toBe(shared);
    expect(result[4]).toEqual({ id: 1 });
  });

  it("derives keys with a synchronous keySelector receiving the input index", async () => {
    const indexes: number[] = [];
    const result = await collect(
      streamFrom(["a", "bb", "c", "dd", "eee"])
        .pipeThrough(unique((chunk: string, index) => {
          indexes.push(index);
          return chunk.length;
        })),
    );
    expect(result).toEqual(["a", "bb", "eee"]);
    expect(indexes).toEqual([0, 1, 2, 3, 4]);
  });

  it("derives keys with an asynchronous keySelector from options", async () => {
    const result = await collect(
      streamFrom([{ id: 1 }, { id: 2 }, { id: 1 }])
        .pipeThrough(new UniqueTransformStream({
          keySelector: async (chunk: { id: number }) => Promise.resolve(chunk.id),
        })),
    );
    expect(result).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it("accepts options without a keySelector and forwards queuing strategies", async () => {
    const result = await collect(
      streamFrom([1, 1, 2]).pipeThrough(unique({
        maxTrackedKeys: 4,
        writableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
        readableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
      })),
    );
    expect(result).toEqual([1, 2]);
  });

  it("errors when an unseen key would exceed maxTrackedKeys", async () => {
    await expect(
      collect(streamFrom([1, 2, 3]).pipeThrough(unique({ maxTrackedKeys: 2 }))),
    ).rejects.toThrow(RangeError);
    await expect(
      collect(streamFrom([1, 2, 3]).pipeThrough(unique({ maxTrackedKeys: 2 }))),
    ).rejects.toThrow("maxTrackedKeys (2)");
  });

  it("drops already-seen keys after reaching maxTrackedKeys without erroring", async () => {
    expect(
      await collect(streamFrom([1, 2, 1, 2, 1]).pipeThrough(unique({ maxTrackedKeys: 2 }))),
    ).toEqual([1, 2]);
    // A later unseen key still errors.
    await expect(
      collect(streamFrom([1, 2, 1, 3]).pipeThrough(unique({ maxTrackedKeys: 2 }))),
    ).rejects.toThrow(RangeError);
  });

  it("errors the stream when the keySelector throws or rejects", async () => {
    const failure = new Error("key failure");
    await expect(
      collect(streamFrom([1, 2]).pipeThrough(unique((chunk: number) => {
        if (chunk === 2) {
          throw failure;
        }
        return chunk;
      }))),
    ).rejects.toBe(failure);
    await expect(
      collect(streamFrom([1]).pipeThrough(unique(async () => Promise.reject(failure)))),
    ).rejects.toBe(failure);
  });

  it("rejects invalid arguments synchronously", () => {
    expect(() => unique(123 as never)).toThrow(TypeError);
    expect(() => unique("key" as never)).toThrow(TypeError);
    expect(() => unique(null as never)).toThrow(TypeError);
    expect(() => unique([] as never)).toThrow(TypeError);
    expect(() => unique({ keySelector: 123 as never })).toThrow(TypeError);
    expect(() => unique((chunk: number) => chunk, { keySelector: (chunk: number) => chunk } as never))
      .toThrow(TypeError);
    expect(() => unique({} as never, {} as never)).toThrow(TypeError);
    expect(() => unique(undefined as never, {} as never)).toThrow(TypeError);
    expect(() => unique((chunk: number) => chunk, null as never)).toThrow(TypeError);
    expect(() => unique({ maxTrackedKeys: 0 })).toThrow(RangeError);
    expect(() => unique({ maxTrackedKeys: -1 })).toThrow(RangeError);
    expect(() => unique({ maxTrackedKeys: 1.5 })).toThrow(RangeError);
    expect(() => unique({ maxTrackedKeys: Number.NaN })).toThrow(RangeError);
    expect(() => unique({ maxTrackedKeys: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => unique({ maxTrackedKeys: "2" as never })).toThrow(TypeError);
    expect(() => unique({ maxTrackedKeys: null as never })).toThrow(TypeError);
  });

  it("accepts a keySelector with options as the second argument", async () => {
    const result = await collect(
      streamFrom(["a", "bb", "c"]).pipeThrough(unique((chunk: string) => chunk.length, {
        maxTrackedKeys: 4,
        writableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
        readableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
      })),
    );
    expect(result).toEqual(["a", "bb"]);
  });

  it("applies the writable queuing strategy", () => {
    const stream = unique<number>({
      writableStrategy: new CountQueuingStrategy({ highWaterMark: 3 }),
    });
    const writer = stream.writable.getWriter();
    expect(writer.desiredSize).toBe(3);
  });

  it("forwards chunks before an error and not the failing chunk", async () => {
    const reader = streamFrom([1, 2, 3])
      .pipeThrough(unique({ maxTrackedKeys: 2 }))
      .getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    await expect(reader.read()).resolves.toEqual({ done: false, value: 2 });
    await expect(reader.read()).rejects.toThrow(RangeError);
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
    const reader = source.pipeThrough(unique()).getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    await reader.cancel("stop");
    expect(cancelled).toBe("stop");

    const failure = new Error("upstream");
    const errored = new ReadableStream<number>({
      start(controller) {
        controller.error(failure);
      },
    });
    await expect(collect(errored.pipeThrough(unique()))).rejects.toBe(failure);
  });

  it("handles boundary limits and special key values", async () => {
    expect(await collect(streamFrom([1, 1]).pipeThrough(unique({ maxTrackedKeys: 1 }))))
      .toEqual([1]);
    expect(() => unique({ maxTrackedKeys: Number.MAX_SAFE_INTEGER + 1 })).toThrow(RangeError);
    const result = await collect(
      streamFrom([1, 2, 3, 4]).pipeThrough(unique((chunk: number) => [undefined, Number.NaN, 0, -0][chunk - 1])),
    );
    expect(result).toEqual([1, 2, 3]);
    const thenable = await collect(
      streamFrom([1, 1, 2]).pipeThrough(unique((chunk: number) => ({
        then: (resolve: (value: number) => void) => {
          resolve(chunk);
        },
      }) as PromiseLike<number>)),
    );
    expect(thenable).toEqual([1, 2]);
  });

  it("exposes a shorthand factory returning a UniqueTransformStream", () => {
    expect(unique()).toBeInstanceOf(UniqueTransformStream);
    expect(unique((chunk: number) => chunk)).toBeInstanceOf(UniqueTransformStream);
    expectTypeOf(unique<number>()).toEqualTypeOf<UniqueTransformStream<number, number>>();
    expectTypeOf(unique((chunk: string) => chunk.length))
      .toEqualTypeOf<UniqueTransformStream<string, number>>();
  });
});
