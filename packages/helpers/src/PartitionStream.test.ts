import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { partition, PartitionStream } from "./PartitionStream.js";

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

async function tick(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe("PartitionStream", () => {
  it("routes each chunk to exactly one output, evaluating the predicate once with its index", async () => {
    const seen: Array<[number, number]> = [];
    const [evens, odds] = partition(streamFrom([0, 1, 2, 3, 4, 5]), (value, index) => {
      seen.push([value, index]);
      return value % 2 === 0;
    });

    expect(evens).toBeInstanceOf(ReadableStream);
    expect(odds).toBeInstanceOf(ReadableStream);
    await expect(collect(evens)).resolves.toEqual([0, 2, 4]);
    await expect(collect(odds)).resolves.toEqual([1, 3, 5]);
    expect(seen).toEqual([[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]);
  });

  it("supports asynchronous predicates", async () => {
    const [matched, unmatched] = partition(
      streamFrom([1, 2, 3, 4]),
      async value => await Promise.resolve(value > 2),
    );

    await expect(collect(matched)).resolves.toEqual([3, 4]);
    await expect(collect(unmatched)).resolves.toEqual([1, 2]);
  });

  it("narrows both output types with a synchronous type-guard predicate", async () => {
    const mixed: Array<string | number> = ["a", 1, "b", 2];
    const isString = (value: string | number): value is string => typeof value === "string";

    const [strings, numbers] = partition(streamFrom(mixed), isString);
    const stringResult: string[] = await collect(strings);
    const numberResult: number[] = await collect(numbers);
    expect(stringResult).toEqual(["a", "b"]);
    expect(numberResult).toEqual([1, 2]);

    const stream = new PartitionStream<string | number, string>(isString);
    const writer = stream.writable.getWriter();
    const writeAll = (async () => {
      for (const value of mixed) {
        await writer.write(value);
      }
      await writer.close();
    })();
    const classStrings: string[] = await collect(stream.matched);
    const classNumbers: number[] = await collect(stream.unmatched);
    await writeAll;
    expect(classStrings).toEqual(["a", "b"]);
    expect(classNumbers).toEqual([1, 2]);
  });

  it("exposes a writable and two readable sides on the class", () => {
    const stream = new PartitionStream<number>(value => value > 0);
    expect(stream.writable).toBeInstanceOf(WritableStream);
    expect(stream.matched).toBeInstanceOf(ReadableStream);
    expect(stream.unmatched).toBeInstanceOf(ReadableStream);
  });

  it("accepts queuing strategies for all three sides", async () => {
    const stream = new PartitionStream<number>(value => value > 0, {
      writableStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
      matchedStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
      unmatchedStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
    });
    const writer = stream.writable.getWriter();
    await writer.write(1);
    await writer.write(-1);
    await writer.close();
    await expect(collect(stream.matched)).resolves.toEqual([1]);
    await expect(collect(stream.unmatched)).resolves.toEqual([-1]);
  });

  it("closes both outputs for an empty source", async () => {
    const [matched, unmatched] = partition(streamFrom<number>([]), value => value > 0);
    await expect(collect(matched)).resolves.toEqual([]);
    await expect(collect(unmatched)).resolves.toEqual([]);
  });

  it("errors both outputs when the source errors", async () => {
    const failure = new Error("source failed");
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
        controller.error(failure);
      },
    });
    const [matched, unmatched] = partition(source, value => value > 0);
    await expect(collect(matched)).rejects.toBe(failure);
    await expect(collect(unmatched)).rejects.toBe(failure);
  });

  it("errors both outputs and the writable when the predicate throws", async () => {
    const failure = new Error("predicate failed");
    const stream = new PartitionStream<number>(() => {
      throw failure;
    });
    const writer = stream.writable.getWriter();
    await expect(writer.write(1)).rejects.toBe(failure);
    await expect(collect(stream.matched)).rejects.toBe(failure);
    await expect(collect(stream.unmatched)).rejects.toBe(failure);

    const [matched, unmatched] = partition(streamFrom([1]), () => {
      throw failure;
    });
    await expect(collect(matched)).rejects.toBe(failure);
    await expect(collect(unmatched)).rejects.toBe(failure);
  });

  it("errors the remaining output when the predicate throws after the other was cancelled", async () => {
    const failure = new Error("late failure");
    const stream = new PartitionStream<number>(() => {
      throw failure;
    });
    await stream.matched.cancel();
    const writer = stream.writable.getWriter();
    await expect(writer.write(1)).rejects.toBe(failure);
    await expect(collect(stream.unmatched)).rejects.toBe(failure);
  });

  it("errors both outputs when the writable side is aborted", async () => {
    const failure = new Error("aborted");
    const stream = new PartitionStream<number>(value => value > 0);
    const writer = stream.writable.getWriter();
    await writer.write(1);
    await writer.abort(failure);
    await expect(collect(stream.matched)).rejects.toBe(failure);
    await expect(collect(stream.unmatched)).rejects.toBe(failure);
  });

  it("does not deadlock when one output is consumed to completion before the other", async () => {
    const stream = new PartitionStream<number>(value => value % 2 === 0);
    const writer = stream.writable.getWriter();
    const writeAll = (async () => {
      for (const value of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
        await writer.write(value);
      }
      await writer.close();
    })();

    // Fully consume matched first; the unmatched chunks queue up meanwhile.
    await expect(collect(stream.matched)).resolves.toEqual([0, 2, 4, 6, 8]);
    await writeAll;
    await expect(collect(stream.unmatched)).resolves.toEqual([1, 3, 5, 7, 9]);
  });

  it("buffers chunks for a slow output and delivers them when it is read later", async () => {
    const [evens, odds] = partition(
      streamFrom([0, 1, 2, 3, 4, 5]),
      value => value % 2 === 0,
      { maxBufferedChunks: 10 },
    );
    await expect(collect(evens)).resolves.toEqual([0, 2, 4]);
    await expect(collect(odds)).resolves.toEqual([1, 3, 5]);
  });

  it("delivers chunks queued before close once the outputs are read", async () => {
    const stream = new PartitionStream<number>(value => value % 2 === 0);
    const writer = stream.writable.getWriter();
    await writer.write(0);
    await writer.write(1);
    await writer.write(2);
    await writer.close();
    await expect(collect(stream.matched)).resolves.toEqual([0, 2]);
    await expect(collect(stream.unmatched)).resolves.toEqual([1]);
  });

  it("discards chunks for a cancelled output and completes the other output", async () => {
    const predicate = vi.fn((value: number) => value % 2 === 0);
    const stream = new PartitionStream<number>(predicate);
    const writer = stream.writable.getWriter();
    await writer.write(0);
    await stream.matched.cancel();
    await writer.write(1);
    await writer.write(2);
    await writer.write(3);
    await writer.close();
    await expect(collect(stream.unmatched)).resolves.toEqual([1, 3]);
    expect(predicate).toHaveBeenCalledTimes(4);
  });

  it("unblocks a waiting write when one output is cancelled", async () => {
    const stream = new PartitionStream<number>(value => value % 2 === 0);
    const writer = stream.writable.getWriter();
    await tick();
    await writer.write(0);
    await writer.write(1);
    await writer.write(2);
    // Both outputs now hold buffered chunks, so this write waits for a pull.
    const waiting = writer.write(3);
    await tick();
    await stream.unmatched.cancel();
    await expect(waiting).resolves.toBeUndefined();
    await writer.write(4);
    await writer.close();
    await expect(collect(stream.matched)).resolves.toEqual([0, 2, 4]);
  });

  it("cancels the source when both outputs are cancelled", async () => {
    let sourceCancelled = false;
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
      },
      cancel() {
        sourceCancelled = true;
      },
    });
    const [matched, unmatched] = partition(source, value => value > 0);
    await matched.cancel();
    await unmatched.cancel();
    await tick();
    expect(sourceCancelled).toBe(true);
  });

  it("errors the writable when both outputs are cancelled", async () => {
    const stream = new PartitionStream<number>(value => value > 0);
    const writer = stream.writable.getWriter();
    const reason = new Error("no longer needed");
    await stream.matched.cancel(reason);
    await stream.unmatched.cancel(reason);
    await expect(writer.write(1)).rejects.toBe(reason);
  });

  it("rejects invalid maxBufferedChunks values", () => {
    const predicate = (value: number) => value > 0;
    expect(() => new PartitionStream(predicate, { maxBufferedChunks: 0 })).toThrow(RangeError);
    expect(() => new PartitionStream(predicate, { maxBufferedChunks: -1 })).toThrow(RangeError);
    expect(() => new PartitionStream(predicate, { maxBufferedChunks: 1.5 })).toThrow(RangeError);
    expect(() => new PartitionStream(predicate, { maxBufferedChunks: Number.NaN }))
      .toThrow(RangeError);
    expect(() => new PartitionStream(predicate, { maxBufferedChunks: Number.POSITIVE_INFINITY }))
      .toThrow(RangeError);
    expect(() => new PartitionStream(predicate, { maxBufferedChunks: Number.NEGATIVE_INFINITY }))
      .toThrow(RangeError);
  });

  it("types both outputs as the chunk type when no type guard is used", () => {
    const stream = new PartitionStream<number>(value => value > 0);
    expectTypeOf(stream.matched).toEqualTypeOf<ReadableStream<number>>();
    expectTypeOf(stream.unmatched).toEqualTypeOf<ReadableStream<number>>();

    const [matched, unmatched] = partition(streamFrom([1]), value => value > 0);
    expectTypeOf(matched).toEqualTypeOf<ReadableStream<number>>();
    expectTypeOf(unmatched).toEqualTypeOf<ReadableStream<number>>();
  });

  it("types the outputs as the narrowed and remaining types with a type guard", () => {
    const isString = (value: string | number): value is string => typeof value === "string";
    const stream = new PartitionStream(isString);
    expectTypeOf(stream.matched).toEqualTypeOf<ReadableStream<string>>();
    expectTypeOf(stream.unmatched).toEqualTypeOf<ReadableStream<number>>();

    const [matched, unmatched] = partition(streamFrom<string | number>([]), isString);
    expectTypeOf(matched).toEqualTypeOf<ReadableStream<string>>();
    expectTypeOf(unmatched).toEqualTypeOf<ReadableStream<number>>();
  });

  it("narrows the outputs of partition() with a generic unknown guard", () => {
    const isStringValue = (value: unknown): value is string => typeof value === "string";
    const [strings, numbers] = partition(streamFrom<string | number>([]), isStringValue);
    expectTypeOf(strings).toEqualTypeOf<ReadableStream<string>>();
    expectTypeOf(numbers).toEqualTypeOf<ReadableStream<number>>();
  });

  it("narrows the outputs of partition() with an inline generic unknown guard", () => {
    const [strings, numbers] = partition(
      streamFrom<string | number>([]),
      (value: unknown): value is string => typeof value === "string",
    );
    expectTypeOf(strings).toEqualTypeOf<ReadableStream<string>>();
    expectTypeOf(numbers).toEqualTypeOf<ReadableStream<number>>();
  });

  it("computes the unmatched type when chunk and matched are given explicitly", () => {
    const isString = (value: string | number): value is string => typeof value === "string";
    const stream = new PartitionStream<string | number, string>(isString);
    expectTypeOf(stream.matched).toEqualTypeOf<ReadableStream<string>>();
    expectTypeOf(stream.unmatched).toEqualTypeOf<ReadableStream<number>>();
  });

  it("keeps both output types at the chunk type for an async predicate", () => {
    const stream = new PartitionStream<number>(async value => await Promise.resolve(value > 0));
    expectTypeOf(stream.matched).toEqualTypeOf<ReadableStream<number>>();
    expectTypeOf(stream.unmatched).toEqualTypeOf<ReadableStream<number>>();

    const [matched, unmatched] = partition(
      streamFrom([1]),
      async value => await Promise.resolve(value > 0),
    );
    expectTypeOf(matched).toEqualTypeOf<ReadableStream<number>>();
    expectTypeOf(unmatched).toEqualTypeOf<ReadableStream<number>>();
  });

  it("infers the narrowed types when queuing strategies are supplied", () => {
    const isString = (value: string | number): value is string => typeof value === "string";
    const stream = new PartitionStream(isString, {
      matchedStrategy: {
        size: (chunk) => {
          expectTypeOf(chunk).toEqualTypeOf<string>();
          return chunk.length;
        },
      },
      unmatchedStrategy: {
        size: (chunk) => {
          expectTypeOf(chunk).toEqualTypeOf<number>();
          return chunk;
        },
      },
    });
    expectTypeOf(stream.matched).toEqualTypeOf<ReadableStream<string>>();
    expectTypeOf(stream.unmatched).toEqualTypeOf<ReadableStream<number>>();
  });

  it("documents that giving only the chunk type argument disables matched inference", () => {
    // Known TypeScript behavior: when any type argument is given explicitly,
    // the remaining ones are not inferred (partial type argument inference is
    // not supported), so Matched falls back to Chunk here. Prefer omitting
    // the type arguments, as in the tests above, or using partition().
    const isString = (value: string | number): value is string => typeof value === "string";
    const stream = new PartitionStream<string | number>(isString);
    expectTypeOf(stream.matched).toEqualTypeOf<ReadableStream<string | number>>();
    expectTypeOf(stream.unmatched).toEqualTypeOf<ReadableStream<string | number>>();
  });

  it("errors the stream when buffered chunks exceed maxBufferedChunks", async () => {
    const stream = new PartitionStream<number>(value => value % 2 === 0, {
      maxBufferedChunks: 1,
    });
    const writer = stream.writable.getWriter();
    await tick();
    // The first unmatched chunk is delivered to the waiting pull; the second is
    // buffered (at the limit); the third exceeds the limit and errors the stream.
    await writer.write(1);
    await writer.write(3);
    await expect(writer.write(5)).rejects.toThrow(RangeError);
    await expect(collect(stream.matched)).rejects.toThrow(RangeError);
    await expect(collect(stream.unmatched)).rejects.toThrow(RangeError);
  });

  it("keeps a write waiting while both outputs are full and releases it when an output is read", async () => {
    const stream = new PartitionStream<number>(value => value % 2 === 0);
    const writer = stream.writable.getWriter();
    await tick();
    await writer.write(0);
    await writer.write(1);
    await writer.write(2);
    // Both outputs now hold buffered chunks, so this write waits for a pull.
    let settled = false;
    const waiting = writer.write(3).then(() => {
      settled = true;
    });
    await tick();
    expect(settled).toBe(false);
    // Reading from one output pulls its buffered chunk and releases the write.
    const reader = stream.matched.getReader();
    await expect(reader.read()).resolves.toEqual({ value: 0, done: false });
    await tick();
    expect(settled).toBe(true);
    await waiting;
    reader.releaseLock();
    const finishWrites = (async () => {
      await writer.write(4);
      await writer.close();
    })();
    await expect(collect(stream.matched)).resolves.toEqual([2, 4]);
    await finishWrites;
    await expect(collect(stream.unmatched)).resolves.toEqual([1, 3]);
  });

  it("errors both outputs instead of deadlocking when aborted while a write is waiting", async () => {
    const failure = new Error("abort while waiting");
    const stream = new PartitionStream<number>(value => value % 2 === 0);
    const writer = stream.writable.getWriter();
    await tick();
    await writer.write(0);
    await writer.write(1);
    await writer.write(2);
    // This write waits because both outputs hold buffered chunks; nobody ever
    // reads the outputs, so only the abort can settle it.
    const waiting = writer.write(3);
    const waitingAssertion = expect(waiting).rejects.toBe(failure);
    await tick();
    await writer.abort(failure);
    await waitingAssertion;
    await expect(collect(stream.matched)).rejects.toBe(failure);
    await expect(collect(stream.unmatched)).rejects.toBe(failure);
  });

  it("errors both outputs when aborted while an asynchronous predicate is evaluating", async () => {
    const failure = new Error("abort during predicate");
    let releasePredicate!: (value: boolean) => void;
    const stream = new PartitionStream<number>(() => new Promise<boolean>((resolve) => {
      releasePredicate = resolve;
    }));
    const writer = stream.writable.getWriter();
    const writePromise = writer.write(1);
    const writeAssertion = expect(writePromise).rejects.toBe(failure);
    await tick();
    const abortPromise = writer.abort(failure);
    releasePredicate(true);
    await abortPromise;
    await writeAssertion;
    await expect(collect(stream.matched)).rejects.toBe(failure);
    await expect(collect(stream.unmatched)).rejects.toBe(failure);
  });

  it("errors both outputs when the source errors while a write is waiting for the outputs", async () => {
    const failure = new Error("source failed while waiting");
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(0);
        controller.enqueue(1);
        controller.enqueue(2);
        controller.enqueue(3);
        controller.error(failure);
      },
    });
    const [matched, unmatched] = partition(source, value => value % 2 === 0);
    await expect(collect(matched)).rejects.toBe(failure);
    await expect(collect(unmatched)).rejects.toBe(failure);
  });

  it("errors both outputs when an asynchronous predicate rejects", async () => {
    const failure = new Error("async predicate failed");
    const stream = new PartitionStream<number>(async (value) => {
      await Promise.resolve();
      if (value === 2) {
        throw failure;
      }
      return value % 2 === 0;
    });
    const writer = stream.writable.getWriter();
    await writer.write(0);
    await expect(writer.write(2)).rejects.toBe(failure);
    await expect(collect(stream.matched)).rejects.toBe(failure);
    await expect(collect(stream.unmatched)).rejects.toBe(failure);
  });

  it("evaluates asynchronous predicates in input order, never concurrently", async () => {
    const evaluationOrder: number[] = [];
    let active = 0;
    let maxActive = 0;
    const [matched, unmatched] = partition(streamFrom([0, 1, 2, 3, 4, 5]), async (value) => {
      evaluationOrder.push(value);
      active += 1;
      maxActive = Math.max(maxActive, active);
      // Later chunks resolve sooner; the output order must still follow the
      // input order because evaluations never overlap.
      await new Promise(resolve => setTimeout(resolve, (5 - value) * 2));
      active -= 1;
      return value % 2 === 0;
    });
    await expect(collect(matched)).resolves.toEqual([0, 2, 4]);
    await expect(collect(unmatched)).resolves.toEqual([1, 3, 5]);
    expect(evaluationOrder).toEqual([0, 1, 2, 3, 4, 5]);
    expect(maxActive).toBe(1);
  });

  it("discards chunks for a cancelled unmatched output and completes the matched output", async () => {
    const predicate = vi.fn((value: number) => value % 2 === 0);
    const stream = new PartitionStream<number>(predicate);
    const writer = stream.writable.getWriter();
    await writer.write(1);
    await stream.unmatched.cancel();
    await writer.write(0);
    await writer.write(2);
    await writer.write(3);
    await writer.close();
    await expect(collect(stream.matched)).resolves.toEqual([0, 2]);
    expect(predicate).toHaveBeenCalledTimes(4);
  });

  it("unblocks a waiting write when both outputs are cancelled", async () => {
    const stream = new PartitionStream<number>(value => value % 2 === 0);
    const writer = stream.writable.getWriter();
    await tick();
    await writer.write(0);
    await writer.write(1);
    await writer.write(2);
    // Both outputs now hold buffered chunks, so this write waits for a pull.
    const waiting = writer.write(3);
    await tick();
    await stream.matched.cancel();
    await stream.unmatched.cancel();
    await expect(waiting).resolves.toBeUndefined();
  });

  it("propagates the completing cancel reason to the source", async () => {
    let sourceCancelled = false;
    let cancelReason: unknown;
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
      },
      cancel(reason) {
        sourceCancelled = true;
        cancelReason = reason;
      },
    });
    const [matched, unmatched] = partition(source, value => value > 0);
    await matched.cancel(new Error("matched done"));
    await tick();
    expect(sourceCancelled).toBe(false);
    const completingReason = new Error("unmatched done");
    await unmatched.cancel(completingReason);
    await tick();
    await tick();
    expect(sourceCancelled).toBe(true);
    expect(cancelReason).toBe(completingReason);
  });

  it("closes the other output empty when all chunks route to one side", async () => {
    const [matched, unmatched] = partition(streamFrom([2, 4, 6]), value => value % 2 === 0);
    await expect(collect(matched)).resolves.toEqual([2, 4, 6]);
    await expect(collect(unmatched)).resolves.toEqual([]);
  });

  it("supports consuming both outputs concurrently", async () => {
    const [matched, unmatched] = partition(
      streamFrom([0, 1, 2, 3, 4, 5]),
      value => value % 2 === 0,
    );
    const [evens, odds] = await Promise.all([collect(matched), collect(unmatched)]);
    expect(evens).toEqual([0, 2, 4]);
    expect(odds).toEqual([1, 3, 5]);
  });

  it("does not deadlock when the unmatched output is consumed before the matched output", async () => {
    const [matched, unmatched] = partition(
      streamFrom([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
      value => value % 2 === 0,
    );
    await expect(collect(unmatched)).resolves.toEqual([1, 3, 5, 7, 9]);
    await expect(collect(matched)).resolves.toEqual([0, 2, 4, 6, 8]);
  });

  it("routes falsy chunks like any other chunk", async () => {
    const input: unknown[] = [undefined, null, 0, "", false, 1, "x"];
    const [truthy, falsy] = partition(streamFrom(input), value => Boolean(value));
    await expect(collect(truthy)).resolves.toEqual([1, "x"]);
    await expect(collect(falsy)).resolves.toEqual([undefined, null, 0, "", false]);
  });

  it("applies maxBufferedChunks again after an output has been read once", async () => {
    const stream = new PartitionStream<number>(() => true, { maxBufferedChunks: 1 });
    const writer = stream.writable.getWriter();
    await tick();
    await writer.write(1);
    const reader = stream.matched.getReader();
    await expect(reader.read()).resolves.toEqual({ value: 1, done: false });
    reader.releaseLock();
    await tick();
    // The next chunk is delivered against the renewed pull; the one after is
    // buffered (at the limit); the one after that exceeds the limit.
    await writer.write(2);
    await writer.write(3);
    await expect(writer.write(4)).rejects.toThrow(RangeError);
    await expect(collect(stream.matched)).rejects.toThrow(RangeError);
    await expect(collect(stream.unmatched)).rejects.toThrow(RangeError);
  });

  it("uses a custom size function for an output's backpressure accounting", async () => {
    const size = vi.fn((value: number) => value);
    const stream = new PartitionStream<number>(value => value > 0, {
      matchedStrategy: { highWaterMark: 2, size },
    });
    const writer = stream.writable.getWriter();
    await tick();
    await writer.write(2);
    await writer.write(2);
    expect(size).toHaveBeenCalledWith(2);
    await writer.close();
    await expect(collect(stream.matched)).resolves.toEqual([2, 2]);
    await expect(collect(stream.unmatched)).resolves.toEqual([]);
  });

  it("delivers queued and subsequent chunks when readable strategies use highWaterMark 0", async () => {
    const stream = new PartitionStream<number>(value => value % 2 === 0, {
      matchedStrategy: { highWaterMark: 0 },
      unmatchedStrategy: { highWaterMark: 0 },
    });
    const writer = stream.writable.getWriter();
    // With highWaterMark 0, chunks queue until pulled; write 0 and 2 to matched first.
    await writer.write(0);
    await writer.write(2);
    // Writing 1 to unmatched blocks because both branches now have queued chunks and no pull.
    const writeUnmatched = writer.write(1);

    const matchedReader = stream.matched.getReader();
    await expect(matchedReader.read()).resolves.toEqual({ value: 0, done: false });
    await expect(matchedReader.read()).resolves.toEqual({ value: 2, done: false });
    await writeUnmatched;

    // Reading while the branch queue is empty sets demand and receives the next chunk directly.
    const nextMatched = matchedReader.read();
    await tick();
    await writer.write(4);
    await expect(nextMatched).resolves.toEqual({ value: 4, done: false });

    await writer.close();
    await expect(matchedReader.read()).resolves.toEqual({ value: undefined, done: true });
    matchedReader.releaseLock();
    await expect(collect(stream.unmatched)).resolves.toEqual([1]);
  });

  it("enforces maxBufferedChunks accurately after a pull drains the branch queue", async () => {
    const stream = new PartitionStream<number>(() => true, { maxBufferedChunks: 1 });
    const writer = stream.writable.getWriter();
    await tick();
    // Chunk 1 fills the output's internal queue; chunk 2 sits in the branch queue (at the limit).
    await writer.write(1);
    await writer.write(2);

    // Reading chunk 1 causes pull() to move chunk 2 into the output's internal queue (now full
    // again, desiredSize === 0). Chunk 3 must therefore enter the branch queue (at the limit),
    // and chunk 4 must exceed maxBufferedChunks rather than slipping into the internal queue.
    const reader = stream.matched.getReader();
    await expect(reader.read()).resolves.toEqual({ value: 1, done: false });
    reader.releaseLock();
    await tick();

    await writer.write(3);
    await expect(writer.write(4)).rejects.toThrow(RangeError);
    await expect(collect(stream.matched)).rejects.toThrow(RangeError);
    await expect(collect(stream.unmatched)).rejects.toThrow(RangeError);
  });

  it("drains multiple queued chunks per pull when highWaterMark is greater than 1", async () => {
    const stream = new PartitionStream<number>(() => true, {
      matchedStrategy: new CountQueuingStrategy({ highWaterMark: 2 }),
    });
    const writer = stream.writable.getWriter();
    await tick();
    await writer.write(1);
    await writer.write(2);
    await writer.write(3);
    await writer.write(4);
    await writer.write(5);
    await writer.close();
    await expect(collect(stream.matched)).resolves.toEqual([1, 2, 3, 4, 5]);
    await expect(collect(stream.unmatched)).resolves.toEqual([]);
  });
});
