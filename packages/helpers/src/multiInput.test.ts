import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { concat, zip } from "./multiInput.js";
import type { ChunkOf, ConcatOptions, ZipOptions } from "./multiInput.js";

function streamFrom<T>(
  items: readonly T[],
  onCancel?: (reason: unknown) => void | PromiseLike<void>,
): ReadableStream<T> {
  return new ReadableStream<T>({
    start(controller) {
      for (const item of items) {
        controller.enqueue(item);
      }
      controller.close();
    },
    cancel(reason) {
      return onCancel?.(reason);
    },
  });
}

/** A stream that never produces a chunk, so reads stay pending. */
function hangingStream(
  onCancel?: (reason: unknown) => void | PromiseLike<void>,
): ReadableStream<number> {
  return new ReadableStream<number>({
    pull() {
      // Never enqueue: the pending read only settles via cancellation.
    },
    cancel(reason) {
      return onCancel?.(reason);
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

async function flush(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await new Promise<void>(resolve => setTimeout(resolve, 0));
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

interface FakeReader {
  read: () => Promise<ReadableStreamReadResult<number>>
  cancel: (reason?: unknown) => Promise<void>
  releaseLock: () => void
}

function fakeSource(reader: FakeReader): ReadableStream<number> {
  return { locked: false, getReader: () => reader } as unknown as ReadableStream<number>;
}

function fakeReader(overrides: Partial<FakeReader> = {}): FakeReader {
  return {
    read: () => new Promise<ReadableStreamReadResult<number>>(() => {}),
    cancel: () => Promise.resolve(),
    releaseLock: () => {},
    ...overrides,
  };
}

describe("zip: basic behavior", () => {
  it("emits tuples and stops at the shortest input, cancelling the rest", async () => {
    const longerCancels: unknown[] = [];
    const shorterCancels: unknown[] = [];
    const longer = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
        controller.enqueue(2);
        controller.enqueue(3);
        // Left open: a closed stream's cancel would not be observable.
      },
      cancel(reason) {
        longerCancels.push(reason);
      },
    });
    const shorter = streamFrom(["a", "b"], reason => void shorterCancels.push(reason));

    const result = await collect(zip([longer, shorter]));

    expect(result).toEqual([[1, "a"], [2, "b"]]);
    expect(longerCancels).toEqual([undefined]);
    expect(shorterCancels).toEqual([]);
    await flush();
    expect(longer.locked).toBe(false);
    expect(shorter.locked).toBe(false);
  });

  it("supports a single source and emits mutable tuples", async () => {
    const result = await collect(zip([streamFrom([1, 2])]));
    expect(result).toEqual([[1], [2]]);
    result[0]?.push(99);
    expect(result[0]).toEqual([1, 99]);
  });

  it("closes immediately when an input is empty, without waiting for the others", async () => {
    const cancels: unknown[] = [];
    const hanging = hangingStream(reason => void cancels.push(reason));

    await expect(collect(zip([streamFrom<number>([]), hanging]))).resolves.toEqual([]);
    expect(cancels).toEqual([undefined]);
    await flush();
    expect(hanging.locked).toBe(false);
  });

  it("starts reads on all inputs simultaneously", async () => {
    const first = deferred<ReadableStreamReadResult<number>>();
    const second = deferred<ReadableStreamReadResult<number>>();
    const firstRead = vi.fn(() => first.promise);
    const secondRead = vi.fn(() => second.promise);
    const zipped = zip([
      fakeSource(fakeReader({ read: firstRead })),
      fakeSource(fakeReader({ read: secondRead })),
    ]);

    const reading = zipped.getReader().read();
    await flush();
    expect(firstRead).toHaveBeenCalledTimes(1);
    expect(secondRead).toHaveBeenCalledTimes(1);

    first.resolve({ done: false, value: 1 });
    second.resolve({ done: false, value: 2 });
    await expect(reading).resolves.toEqual({ done: false, value: [1, 2] });
  });

  it("discards a surplus chunk read from another input in the final round", async () => {
    const surplus = deferred<ReadableStreamReadResult<number>>();
    const finished = deferred<ReadableStreamReadResult<number>>();
    const surplusCancel = vi.fn(() => Promise.resolve());
    const zipped = zip([
      fakeSource(fakeReader({ read: () => surplus.promise, cancel: surplusCancel })),
      fakeSource(fakeReader({ read: () => finished.promise })),
    ]);

    const reading = zipped.getReader().read();
    await flush();
    surplus.resolve({ done: false, value: 42 });
    await flush();
    finished.resolve({ done: true, value: undefined });

    await expect(reading).resolves.toEqual({ done: true, value: undefined });
    expect(surplusCancel).toHaveBeenCalledWith(undefined);
  });

  it("does not read ahead of output demand with a zero high-water mark", async () => {
    const read = vi.fn(() => Promise.resolve({ done: false, value: 1 } as const));
    const zipped = zip([fakeSource(fakeReader({ read })), streamFrom([10, 20])], {
      readableStrategy: { highWaterMark: 0 },
    });

    await flush();
    expect(read).not.toHaveBeenCalled();

    const reader = zipped.getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: [1, 10] });
    expect(read).toHaveBeenCalledTimes(1);
    await reader.cancel();
  });
});

describe("zip: errors and cancellation", () => {
  it("errors with the first input error and cancels the others with it", async () => {
    const failure = new Error("boom");
    const cancels: unknown[] = [];
    const hanging = hangingStream(reason => void cancels.push(reason));
    const failing = new ReadableStream<number>({
      start(controller) {
        controller.error(failure);
      },
    });

    await expect(collect(zip([failing, hanging]))).rejects.toBe(failure);
    expect(cancels).toEqual([failure]);
    await flush();
    expect(failing.locked).toBe(false);
    expect(hanging.locked).toBe(false);
  });

  it("keeps the original error when cancelling another input fails", async () => {
    const failure = new Error("boom");
    const failing = new ReadableStream<number>({
      start(controller) {
        controller.error(failure);
      },
    });
    const cancelFailure = hangingStream(() => Promise.reject(new Error("cancel failed")));

    await expect(collect(zip([failing, cancelFailure]))).rejects.toBe(failure);
    await flush();
  });

  it("treats a synchronously throwing read as an input error", async () => {
    const failure = new Error("sync read failure");
    const cancels: unknown[] = [];
    const hanging = hangingStream(reason => void cancels.push(reason));
    const throwing = fakeSource(fakeReader({
      read: () => {
        throw failure;
      },
    }));

    await expect(collect(zip([throwing, hanging]))).rejects.toBe(failure);
    expect(cancels).toEqual([failure]);
  });

  it("cancels every input with the output cancellation reason", async () => {
    const reason = new Error("stop");
    const firstCancels: unknown[] = [];
    const secondCancels: unknown[] = [];
    const first = hangingStream(r => void firstCancels.push(r));
    const second = hangingStream(r => void secondCancels.push(r));
    const reader = zip([first, second]).getReader();

    const reading = reader.read();
    await flush();
    await reader.cancel(reason);

    await expect(reading).resolves.toEqual({ done: true, value: undefined });
    expect(firstCancels).toEqual([reason]);
    expect(secondCancels).toEqual([reason]);
    await flush();
    expect(first.locked).toBe(false);
    expect(second.locked).toBe(false);
  });

  it("waits for input cancellations to settle without rejecting on their failure", async () => {
    const gate = deferred<void>();
    const slow = hangingStream(() => gate.promise);
    const failing = hangingStream(() => Promise.reject(new Error("cancel failed")));
    const zipped = zip([slow, failing]);

    let settled = false;
    const cancelling = zipped.cancel("reason").then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);

    gate.resolve();
    await cancelling;
    expect(settled).toBe(true);
  });

  it("cancels inputs when the output is cancelled before any read", async () => {
    const cancels: unknown[] = [];
    const first = hangingStream(r => void cancels.push(r));
    const second = hangingStream(r => void cancels.push(r));

    await zip([first, second]).cancel("early");

    expect(cancels).toEqual(["early", "early"]);
    await flush();
    expect(first.locked).toBe(false);
    expect(second.locked).toBe(false);
  });

  it("swallows a synchronously throwing input cancel", async () => {
    const throwing = fakeSource(fakeReader({
      cancel: () => {
        throw new Error("sync cancel failure");
      },
    }));

    await expect(zip([throwing, hangingStream()]).cancel("reason")).resolves.toBeUndefined();
  });

  it("errors and cancels inputs when the readable strategy size() throws", async () => {
    const failure = new Error("size failure");
    const cancels: unknown[] = [];
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
      },
      cancel(reason) {
        cancels.push(reason);
      },
    });
    const zipped = zip([source], {
      readableStrategy: {
        size: () => {
          throw failure;
        },
      },
    });

    await expect(collect(zipped)).rejects.toBe(failure);
    expect(cancels).toEqual([failure]);
  });
});

describe("zip: readable strategy size validation", () => {
  it("errors with RangeError when size() returns an invalid value", async () => {
    const cancels: unknown[] = [];
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(2);
      },
      cancel(reason) {
        cancels.push(reason);
      },
    });
    const zipped = zip([streamFrom([1]), source], {
      readableStrategy: { size: () => Number.NaN },
    });

    await expect(collect(zipped)).rejects.toThrow(RangeError);
    expect(cancels).toHaveLength(1);
    expect(cancels[0]).toBeInstanceOf(RangeError);
  });

  it.each([
    ["a negative number", () => -1],
    ["a non-number", () => "1" as never],
  ])("errors with RangeError when size() returns %s", async (_name, size) => {
    const zipped = zip([streamFrom([1])], { readableStrategy: { size } });
    await expect(collect(zipped)).rejects.toThrow(RangeError);
  });

  it("accepts a valid custom size()", async () => {
    const zipped = zip([streamFrom([1, 2])], {
      readableStrategy: { highWaterMark: 4, size: () => 2 },
    });
    await expect(collect(zipped)).resolves.toEqual([[1], [2]]);
  });
});

describe("zip: late input settlement", () => {
  it("ignores an input error that arrives after another input finished", async () => {
    const finished = deferred<ReadableStreamReadResult<number>>();
    const failing = deferred<ReadableStreamReadResult<number>>();
    const zipped = zip([
      fakeSource(fakeReader({ read: () => finished.promise })),
      fakeSource(fakeReader({ read: () => failing.promise })),
    ]);

    const reading = zipped.getReader().read();
    await flush();
    finished.resolve({ done: true, value: undefined });
    await expect(reading).resolves.toEqual({ done: true, value: undefined });
    failing.reject(new Error("late failure"));
    await flush();
  });
});

describe("concat: basic behavior", () => {
  it("emits inputs in order, skipping empty inputs", async () => {
    const first = streamFrom([1, 2]);
    const empty = streamFrom<number>([]);
    const last = streamFrom([3]);

    await expect(collect(concat([first, empty, last]))).resolves.toEqual([1, 2, 3]);
    await flush();
    expect(first.locked).toBe(false);
    expect(empty.locked).toBe(false);
    expect(last.locked).toBe(false);
  });

  it("supports a single source and all-empty sources", async () => {
    await expect(collect(concat([streamFrom([1])]))).resolves.toEqual([1]);
    await expect(collect(concat([streamFrom<number>([]), streamFrom<number>([])])))
      .resolves.toEqual([]);
  });

  it("locks every source at call time, including later inputs", async () => {
    const first = hangingStream();
    const second = streamFrom([1]);
    const concatenated = concat([first, second]);

    expect(first.locked).toBe(true);
    expect(second.locked).toBe(true);

    await concatenated.cancel();
    await flush();
    expect(first.locked).toBe(false);
    expect(second.locked).toBe(false);
  });

  it("does not read ahead of output demand with a zero high-water mark", async () => {
    const read = vi.fn(() => Promise.resolve({ done: false, value: 1 } as const));
    const concatenated = concat([fakeSource(fakeReader({ read }))], {
      readableStrategy: { highWaterMark: 0 },
    });

    await flush();
    expect(read).not.toHaveBeenCalled();

    const reader = concatenated.getReader();
    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    expect(read).toHaveBeenCalledTimes(1);
    await reader.cancel();
  });
});

describe("concat: errors and cancellation", () => {
  it("errors with the current input error and cancels remaining inputs with it", async () => {
    const failure = new Error("boom");
    const cancels: unknown[] = [];
    let fail!: () => void;
    const failing = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
        fail = () => {
          controller.error(failure);
        };
      },
    });
    const remaining = hangingStream(r => void cancels.push(r));
    const reader = concat([failing, remaining]).getReader();

    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    fail();
    await expect(reader.read()).rejects.toBe(failure);
    expect(cancels).toEqual([failure]);
    await flush();
    expect(failing.locked).toBe(false);
    expect(remaining.locked).toBe(false);
  });

  it("cancels the current and remaining inputs on output cancellation", async () => {
    const reason = new Error("stop");
    const finishedCancels: unknown[] = [];
    const currentCancels: unknown[] = [];
    const remainingCancels: unknown[] = [];
    const finished = streamFrom([1], r => void finishedCancels.push(r));
    const current = hangingStream(r => void currentCancels.push(r));
    const remaining = hangingStream(r => void remainingCancels.push(r));
    const reader = concat([finished, current, remaining]).getReader();

    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    const reading = reader.read();
    await flush();
    await reader.cancel(reason);

    await expect(reading).resolves.toEqual({ done: true, value: undefined });
    expect(finishedCancels).toEqual([]);
    expect(currentCancels).toEqual([reason]);
    expect(remainingCancels).toEqual([reason]);
    await flush();
    expect(current.locked).toBe(false);
    expect(remaining.locked).toBe(false);
  });

  it("waits for input cancellations to settle without rejecting on their failure", async () => {
    const gate = deferred<void>();
    const slow = hangingStream(() => gate.promise);
    const failing = hangingStream(() => Promise.reject(new Error("cancel failed")));
    const concatenated = concat([slow, failing]);

    let settled = false;
    const cancelling = concatenated.cancel("reason").then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);

    gate.resolve();
    await cancelling;
    expect(settled).toBe(true);
  });

  it("ignores a read rejection that arrives after output cancellation", async () => {
    const pending = deferred<ReadableStreamReadResult<number>>();
    const source = fakeSource(fakeReader({ read: () => pending.promise }));
    const concatenated = concat([source]);

    const reader = concatenated.getReader();
    const reading = reader.read();
    await flush();
    await reader.cancel("reason");
    pending.reject(new Error("late failure"));

    await expect(reading).resolves.toEqual({ done: true, value: undefined });
    await flush();
  });

  it("treats a synchronously throwing read as an input error", async () => {
    const failure = new Error("sync read failure");
    const cancels: unknown[] = [];
    const remaining = hangingStream(r => void cancels.push(r));
    const throwing = fakeSource(fakeReader({
      read: () => {
        throw failure;
      },
    }));

    await expect(collect(concat([throwing, remaining]))).rejects.toBe(failure);
    expect(cancels).toEqual([failure]);
  });

  it("errors and cancels inputs when the readable strategy size() throws", async () => {
    const failure = new Error("size failure");
    const currentCancels: unknown[] = [];
    const remainingCancels: unknown[] = [];
    const current = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
      },
      cancel(reason) {
        currentCancels.push(reason);
      },
    });
    const remaining = hangingStream(r => void remainingCancels.push(r));
    const concatenated = concat([current, remaining], {
      readableStrategy: {
        size: () => {
          throw failure;
        },
      },
    });

    await expect(collect(concatenated)).rejects.toBe(failure);
    expect(currentCancels).toEqual([failure]);
    expect(remainingCancels).toEqual([failure]);
  });
});

describe("zip / concat: argument validation", () => {
  it.each([
    ["zip", (sources: never, options?: never) => zip(sources, options)],
    ["concat", (sources: never, options?: never) => concat(sources, options)],
  ])("%s rejects invalid sources synchronously without locking valid ones", (_name, combine) => {
    const valid = streamFrom([1]);

    expect(() => combine("nope" as never)).toThrow(TypeError);
    expect(() => combine([] as never)).toThrow(RangeError);
    expect(() => combine([valid, 42] as never)).toThrow(
      new TypeError("sources[1] must be a ReadableStream"),
    );
    expect(valid.locked).toBe(false);

    const locked = streamFrom([2]);
    const lock = locked.getReader();
    expect(() => combine([valid, locked] as never)).toThrow(
      new TypeError("sources[1] must not be locked"),
    );
    expect(valid.locked).toBe(false);
    lock.releaseLock();

    expect(() => combine([valid, valid] as never)).toThrow(
      new TypeError("sources must not contain the same stream more than once"),
    );
    expect(valid.locked).toBe(false);

    expect(() => combine([valid] as never, null as never)).toThrow(TypeError);
    expect(valid.locked).toBe(false);
  });

  it.each([
    ["zip", (sources: never, options?: never) => zip(sources, options)],
    ["concat", (sources: never, options?: never) => concat(sources, options)],
  ])("%s throws for an invalid readable strategy before locking sources", (_name, combine) => {
    const valid = streamFrom([1]);
    expect(() => combine([valid] as never, { readableStrategy: { highWaterMark: -1 } } as never))
      .toThrow(RangeError);
    expect(valid.locked).toBe(false);
  });

  it("normalizes a throwing sources element getter to TypeError", () => {
    const sources = [streamFrom([1])];
    Object.defineProperty(sources, "0", {
      get() {
        throw new Error("getter failure");
      },
    });
    expect(() => zip(sources as never)).toThrow(TypeError);
  });

  it("normalizes a throwing getReader getter to TypeError", () => {
    const hostile = Object.defineProperty({}, "getReader", {
      get() {
        throw new Error("getter failure");
      },
    });
    expect(() => zip([hostile] as never)).toThrow(
      new TypeError("sources[0] must be a ReadableStream"),
    );
  });

  it("releases already-acquired readers when acquisition fails partway", async () => {
    const first = streamFrom([1]);
    const failure = new Error("getReader failure");
    const hostile = {
      locked: false,
      getReader: () => {
        throw failure;
      },
    } as unknown as ReadableStream<number>;

    expect(() => zip([first, hostile])).toThrow(failure);
    expect(first.locked).toBe(false);
    // The discarded output stream's scheduled pull must not read anything.
    await flush();
    await expect(collect(first)).resolves.toEqual([1]);
  });

  it("rejects a non-standard reader and releases earlier readers", async () => {
    const first = streamFrom([1]);
    const bogus = {
      locked: false,
      getReader: () => 42,
    } as unknown as ReadableStream<number>;
    expect(() => concat([first, bogus])).toThrow(TypeError);
    expect(first.locked).toBe(false);
    await flush();

    const partial = {
      locked: false,
      getReader: () => ({ read: () => Promise.resolve({ done: true, value: undefined }) }),
    } as unknown as ReadableStream<number>;
    expect(() => zip([partial])).toThrow(TypeError);

    const hostileReader = {
      locked: false,
      getReader: () => Object.defineProperty({}, "read", {
        get() {
          throw new Error("getter failure");
        },
      }),
    } as unknown as ReadableStream<number>;
    expect(() => zip([hostileReader])).toThrow(TypeError);
  });

  it("throws before locking sources when the strategy size getter throws", () => {
    const valid = streamFrom([1]);
    const strategy = Object.defineProperty({}, "size", {
      get() {
        throw new Error("getter failure");
      },
    });
    expect(() => zip([valid], { readableStrategy: strategy })).toThrow();
    expect(valid.locked).toBe(false);
  });

  it("normalizes a throwing readableStrategy getter to TypeError", () => {
    const valid = streamFrom([1]);
    const options = Object.defineProperty({}, "readableStrategy", {
      get() {
        throw new Error("getter failure");
      },
    });
    expect(() => zip([valid], options)).toThrow(TypeError);
    expect(valid.locked).toBe(false);
  });

  it("preserves the acquisition error when releasing an earlier reader throws", () => {
    const failure = new Error("getReader failure");
    const throwingRelease = fakeSource(fakeReader({
      releaseLock: () => {
        throw new Error("release failure");
      },
    }));
    const hostile = {
      locked: false,
      getReader: () => {
        throw failure;
      },
    } as unknown as ReadableStream<number>;

    expect(() => zip([throwingRelease, hostile])).toThrow(failure);

    const bogus = {
      locked: false,
      getReader: () => 42,
    } as unknown as ReadableStream<number>;
    expect(() => zip([throwingRelease, bogus])).toThrow(TypeError);
  });
});

describe("zip / concat: structural sources", () => {
  it("accepts cross-realm shaped sources without instanceof checks", async () => {
    // A source from another realm is not an instance of this realm's
    // ReadableStream, but exposes the same getReader/locked shape.
    const foreign = fakeSource(fakeReader({
      read: vi.fn()
        .mockResolvedValueOnce({ done: false, value: 7 })
        .mockResolvedValueOnce({ done: false, value: 8 })
        .mockResolvedValue({ done: true, value: undefined }),
    }));
    expect(foreign).not.toBeInstanceOf(ReadableStream);

    await expect(collect(zip([foreign, streamFrom(["a", "b"])])))
      .resolves.toEqual([[7, "a"], [8, "b"]]);

    const foreignAgain = fakeSource(fakeReader({
      read: vi.fn()
        .mockResolvedValueOnce({ done: false, value: 9 })
        .mockResolvedValue({ done: true, value: undefined }),
    }));
    await expect(collect(concat([streamFrom([1]), foreignAgain]))).resolves.toEqual([1, 9]);
  });
});

describe("zip / concat: types", () => {
  it("infers tuple and union chunk types", () => {
    const numbers = (): ReadableStream<number> => new ReadableStream<number>();
    const strings = (): ReadableStream<string> => new ReadableStream<string>();

    expectTypeOf(zip([numbers(), strings()]))
      .toEqualTypeOf<ReadableStream<[number, string]>>();
    expectTypeOf(zip([numbers(), strings()] as const))
      .toEqualTypeOf<ReadableStream<[number, string]>>();
    expectTypeOf(zip([numbers()])).toEqualTypeOf<ReadableStream<[number]>>();
    expectTypeOf(concat([numbers(), strings()]))
      .toEqualTypeOf<ReadableStream<number | string>>();
    expectTypeOf<ChunkOf<ReadableStream<boolean>>>().toEqualTypeOf<boolean>();

    const zipOptions: ZipOptions<[number, string]> = { readableStrategy: { highWaterMark: 2 } };
    expectTypeOf(zip([numbers(), strings()], zipOptions))
      .toEqualTypeOf<ReadableStream<[number, string]>>();
    const concatOptions: ConcatOptions<number | string> = {};
    expectTypeOf(concat([numbers(), strings()], concatOptions))
      .toEqualTypeOf<ReadableStream<number | string>>();

    const variableLength: ReadableStream<number>[] = [numbers()];
    // Compile-time checks only; never invoked.
    const invalidCalls = (): void => {
      // @ts-expect-error at least one source is required
      zip([]);
      // @ts-expect-error at least one source is required
      concat([]);
      // @ts-expect-error variable-length arrays are not accepted; use a tuple
      zip(variableLength);
      // @ts-expect-error variable-length arrays are not accepted; use a tuple
      concat(variableLength);
    };
    void invalidCalls;
  });
});

describe("zip / concat: review follow-ups", () => {
  it("zip: cancelling after close with queued tuples does not cancel inputs twice", async () => {
    const gate = deferred<void>();
    const longCancels: unknown[] = [];
    const long = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
      },
      cancel(reason) {
        longCancels.push(reason);
        return gate.promise;
      },
    });
    const zipped = zip([long, streamFrom(["a"])], {
      readableStrategy: { highWaterMark: 2 },
    });

    // First tuple is queued, then the short input finishes and the long
    // input's cancellation starts while the tuple is still queued.
    await flush();
    expect(longCancels).toEqual([undefined]);
    expect(long.locked).toBe(true);

    let settled = false;
    const cancelling = zipped.cancel("late").then(() => {
      settled = true;
    });
    await flush();
    expect(longCancels).toEqual([undefined]);
    expect(settled).toBe(false);
    expect(long.locked).toBe(true);

    gate.resolve();
    await cancelling;
    expect(settled).toBe(true);
    await flush();
    expect(long.locked).toBe(false);
  });

  it("concat: cancelling after close with queued chunks resolves cleanly", async () => {
    const cancels: unknown[] = [];
    const source = streamFrom([1, 2], r => void cancels.push(r));
    const concatenated = concat([source], { readableStrategy: { highWaterMark: 3 } });

    await flush();
    await expect(concatenated.cancel("late")).resolves.toBeUndefined();
    expect(cancels).toEqual([]);
  });

  it.each([
    ["zip", () => zip([streamFrom([1])], { readableStrategy: { size: () => Infinity } })],
    ["concat", () => concat([streamFrom([1])], { readableStrategy: { size: () => Infinity } })],
  ])("%s errors with RangeError when size() returns Infinity", async (_name, combine) => {
    await expect(collect(combine() as ReadableStream<unknown>)).rejects.toThrow(RangeError);
  });

  it.each([
    ["NaN", () => Number.NaN],
    ["a negative number", () => -1],
    ["a non-number", () => "1" as never],
  ])("concat errors with RangeError when size() returns %s", async (_name, size) => {
    const concatenated = concat([streamFrom([1])], { readableStrategy: { size } });
    await expect(collect(concatenated)).rejects.toThrow(RangeError);
  });

  it("zip: a failed cleanup cancel after done still closes normally", async () => {
    const failing = hangingStream(() => Promise.reject(new Error("cancel failed")));
    await expect(collect(zip([streamFrom<number>([]), failing]))).resolves.toEqual([]);
    await flush();
  });

  it("concat: a failed cleanup cancel after error keeps the original error", async () => {
    const failure = new Error("boom");
    const failing = new ReadableStream<number>({
      start(controller) {
        controller.error(failure);
      },
    });
    const remaining = hangingStream(() => Promise.reject(new Error("cancel failed")));
    await expect(collect(concat([failing, remaining]))).rejects.toBe(failure);
    await flush();
  });

  it.each([
    ["cancel settles first", true],
    ["read settles first", false],
  ])("releases the lock only after both read and cancel settle (%s)", async (_name, cancelFirst) => {
    const readGate = deferred<ReadableStreamReadResult<number>>();
    const cancelGate = deferred<void>();
    const releaseLock = vi.fn();
    const source = fakeSource(fakeReader({
      read: () => readGate.promise,
      cancel: () => cancelGate.promise,
      releaseLock,
    }));
    const zipped = zip([source]);

    const reader = zipped.getReader();
    const reading = reader.read();
    await flush();
    const cancelling = reader.cancel("reason");
    await flush();
    expect(releaseLock).not.toHaveBeenCalled();

    if (cancelFirst) {
      cancelGate.resolve();
      await flush();
      expect(releaseLock).not.toHaveBeenCalled();
      readGate.resolve({ done: true, value: undefined });
    }
    else {
      readGate.resolve({ done: true, value: undefined });
      await flush();
      expect(releaseLock).not.toHaveBeenCalled();
      cancelGate.resolve();
    }
    await flush();
    expect(releaseLock).toHaveBeenCalledTimes(1);
    await cancelling;
    await expect(reading).resolves.toEqual({ done: true, value: undefined });
  });

  it("zip: the first error wins over later errors and done", async () => {
    const first = deferred<ReadableStreamReadResult<number>>();
    const second = deferred<ReadableStreamReadResult<number>>();
    const failure = new Error("first");
    const zipped = zip([
      fakeSource(fakeReader({ read: () => first.promise })),
      fakeSource(fakeReader({ read: () => second.promise })),
    ]);

    const reading = zipped.getReader().read();
    await flush();
    first.reject(failure);
    await expect(reading).rejects.toBe(failure);
    second.reject(new Error("second"));
    await flush();
  });

  it("zip: late read settlements after output cancellation are ignored", async () => {
    const pending = deferred<ReadableStreamReadResult<number>>();
    const source = fakeSource(fakeReader({ read: () => pending.promise }));
    const zipped = zip([source, streamFrom([1])]);
    const reader = zipped.getReader();

    const reading = reader.read();
    await flush();
    await reader.cancel("reason");
    pending.resolve({ done: false, value: 99 });
    await expect(reading).resolves.toEqual({ done: true, value: undefined });
    await flush();
  });

  it.each([
    ["zip", (size: () => number) => zip([streamFrom([1])], { readableStrategy: { size } })],
    ["concat", (size: () => number) => concat([streamFrom([1])], { readableStrategy: { size } })],
  ])("%s: a size() that cancels the output re-entrantly cancels inputs once", async (
    _name,
    combine,
  ) => {
    const holder: { output?: ReadableStream<unknown> } = {};
    const size = (): number => {
      void holder.output?.cancel("reentrant");
      return 1;
    };
    holder.output = combine(size);
    await flush();
    await expect(collect(holder.output)).resolves.toEqual([]);
  });

  it.each([
    ["zip", (source: ReadableStream<number>) => zip([source, hangingStream()])],
    ["concat", (source: ReadableStream<number>) => concat([source, hangingStream()])],
  ])("%s: a non-standard read result errors the output", async (_name, combine) => {
    const bogus = fakeSource(fakeReader({
      read: () => Promise.resolve(null as never),
    }));
    await expect(collect(combine(bogus) as ReadableStream<unknown>)).rejects.toThrow(TypeError);
  });

  it("snapshots the readable strategy at call time", async () => {
    let sizeCalls = 0;
    const strategy = {
      highWaterMark: 1,
      size: () => {
        sizeCalls += 1;
        return 1;
      },
    };
    const zipped = zip([streamFrom([1])], { readableStrategy: strategy });
    strategy.size = () => {
      throw new Error("mutated");
    };
    await expect(collect(zipped)).resolves.toEqual([[1]]);
    expect(sizeCalls).toBeGreaterThan(0);
  });

  it("throws TypeError for a readableStrategy that is a number", () => {
    const valid = streamFrom([1]);
    expect(() => zip([valid], { readableStrategy: 42 as never })).toThrow(TypeError);
    expect(valid.locked).toBe(false);
  });

  it("accepts an empty readableStrategy object", async () => {
    await expect(collect(zip([streamFrom([1])], { readableStrategy: {} })))
      .resolves.toEqual([[1]]);
  });

  it("accepts a null readableStrategy like the platform does", async () => {
    await expect(collect(zip([streamFrom([1])], { readableStrategy: null as never })))
      .resolves.toEqual([[1]]);
  });

  it("accepts a function-shaped readable strategy", async () => {
    const strategy = Object.assign(() => {}, { highWaterMark: 1, size: () => 1 });
    await expect(collect(zip([streamFrom([1])], { readableStrategy: strategy })))
      .resolves.toEqual([[1]]);
  });
});
