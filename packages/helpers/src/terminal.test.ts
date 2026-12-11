import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { every, find, forEach, reduce, some, toArray } from "./terminal.js";
import type { ToArrayOptions } from "./terminal.js";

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

async function flush(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await new Promise<void>(resolve => setTimeout(resolve, 0));
}

interface FakeReader {
  read: () => Promise<ReadableStreamReadResult<number>>
  cancel: (reason?: unknown) => Promise<void>
  releaseLock: () => void
}

function fakeSource(reader: FakeReader): ReadableStream<number> {
  return { locked: false, getReader: () => reader } as unknown as ReadableStream<number>;
}

describe("terminal functions: basic behavior", () => {
  it("toArray collects every chunk into a new mutable array", async () => {
    const result = await toArray(streamFrom([1, 2, 3]));
    expect(result).toEqual([1, 2, 3]);
    result.push(4);
    expect(result).toEqual([1, 2, 3, 4]);
    expectTypeOf(result).toEqualTypeOf<number[]>();
  });

  it("forEach invokes the callback sequentially with chunk and index", async () => {
    const seen: [number, number][] = [];
    let active = 0;
    let maxActive = 0;
    const result = await forEach(streamFrom([10, 20, 30]), async (chunk, index) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await flush();
      seen.push([chunk, index]);
      active--;
    });
    expect(result).toBeUndefined();
    expect(seen).toEqual([[10, 0], [20, 1], [30, 2]]);
    expect(maxActive).toBe(1);
  });

  it("reduce folds chunks with an asynchronous reducer", async () => {
    const indexes: number[] = [];
    const result = await reduce(streamFrom([1, 2, 3]), (acc, chunk, index) => {
      indexes.push(index);
      return Promise.resolve(acc + chunk);
    }, 100);
    expect(result).toBe(106);
    expect(indexes).toEqual([0, 1, 2]);
  });

  it("reduce supports an explicitly typed accumulator", async () => {
    const result = await reduce<number, number[][]>(streamFrom([1, 2]), (acc, chunk) => {
      acc.push([chunk]);
      return acc;
    }, []);
    expect(result).toEqual([[1], [2]]);
    expectTypeOf(result).toEqualTypeOf<number[][]>();
  });

  it("some resolves true on the first truthy predicate result and cancels upstream", async () => {
    const cancelReasons: unknown[] = [];
    const indexes: number[] = [];
    const source = streamFrom([1, 2, 3, 4], (reason) => {
      cancelReasons.push(reason);
    });
    // A non-boolean truthy result counts as a match.
    const result = await some(source, (chunk, index) => {
      indexes.push(index);
      return (chunk === 3 ? 1 : 0) as unknown as boolean;
    });
    expect(result).toBe(true);
    expect(indexes).toEqual([0, 1, 2]);
    await flush();
    expect(cancelReasons).toEqual([undefined]);
    expect(source.locked).toBe(false);
  });

  it("some resolves false when nothing matches", async () => {
    await expect(some(streamFrom([1, 2]), chunk => chunk > 5)).resolves.toBe(false);
  });

  it("every resolves false on the first falsy predicate result and cancels upstream", async () => {
    const cancelReasons: unknown[] = [];
    const source = streamFrom([2, 4, 5, 6], (reason) => {
      cancelReasons.push(reason);
    });
    const result = await every(source, chunk => Promise.resolve(chunk % 2 === 0));
    expect(result).toBe(false);
    await flush();
    expect(cancelReasons).toEqual([undefined]);
    expect(source.locked).toBe(false);
  });

  it("every resolves true when all chunks match", async () => {
    await expect(every(streamFrom([2, 4]), chunk => chunk % 2 === 0)).resolves.toBe(true);
  });

  it("find resolves with the first matching chunk and cancels upstream", async () => {
    const cancelReasons: unknown[] = [];
    const source = streamFrom(["a", "bb", "ccc"], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(find(source, chunk => Promise.resolve(chunk.length === 2))).resolves.toBe("bb");
    await flush();
    expect(cancelReasons).toEqual([undefined]);
  });

  it("find resolves undefined when nothing matches", async () => {
    await expect(find(streamFrom([1, 2]), chunk => chunk > 5)).resolves.toBeUndefined();
  });

  it("find narrows the chunk type with a synchronous type guard", async () => {
    const isString = (chunk: string | number): chunk is string => typeof chunk === "string";
    const result = await find(streamFrom<string | number>([1, "two", 3]), isString);
    expect(result).toBe("two");
    expectTypeOf(result).toEqualTypeOf<string | undefined>();
  });

  it("find matching an undefined chunk still terminates early", async () => {
    const cancelReasons: unknown[] = [];
    const source = streamFrom<undefined | number>([1, undefined, 3], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(find(source, chunk => chunk === undefined)).resolves.toBeUndefined();
    await flush();
    expect(cancelReasons).toEqual([undefined]);
  });

  it("empty streams resolve with the identity results", async () => {
    const initial = { total: 0 };
    await expect(toArray(streamFrom<number>([]))).resolves.toEqual([]);
    const callback = vi.fn();
    await expect(forEach(streamFrom<number>([]), callback)).resolves.toBeUndefined();
    expect(callback).not.toHaveBeenCalled();
    await expect(reduce(streamFrom<number>([]), (acc, chunk) => acc + chunk, 7)).resolves.toBe(7);
    await expect(
      reduce(streamFrom<number>([]), acc => acc, initial),
    ).resolves.toBe(initial);
    await expect(some(streamFrom<number>([]), () => true)).resolves.toBe(false);
    await expect(every(streamFrom<number>([]), () => false)).resolves.toBe(true);
    await expect(find(streamFrom<number>([]), () => true)).resolves.toBeUndefined();
  });

  it("accepts a structural (cross-realm shaped) source", async () => {
    const results: ReadableStreamReadResult<number>[] = [
      { done: false, value: 1 },
      { done: false, value: 2 },
      { done: true, value: undefined },
    ];
    const releaseLock = vi.fn();
    const source = fakeSource({
      read: () => Promise.resolve(results.shift()!),
      cancel: () => Promise.resolve(),
      releaseLock,
    });
    await expect(toArray(source)).resolves.toEqual([1, 2]);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });
});

describe("terminal functions: validation", () => {
  it("rejects non-stream sources with TypeError and leaves real sources untouched", async () => {
    await expect(toArray(null as unknown as ReadableStream<number>))
      .rejects.toBeInstanceOf(TypeError);
    await expect(toArray(42 as unknown as ReadableStream<number>))
      .rejects.toBeInstanceOf(TypeError);
    await expect(toArray({} as unknown as ReadableStream<number>))
      .rejects.toBeInstanceOf(TypeError);
    await expect(toArray({ getReader: 1 } as unknown as ReadableStream<number>))
      .rejects.toBeInstanceOf(TypeError);
  });

  it("rejects a locked source with TypeError without disturbing the lock holder", async () => {
    const source = streamFrom([1, 2]);
    const reader = source.getReader();
    await expect(toArray(source)).rejects.toBeInstanceOf(TypeError);
    await expect(reader.read()).resolves.toEqual({ done: false, value: 1 });
    reader.releaseLock();
  });

  it("rejects when getReader itself fails, without cancelling", async () => {
    const failure = new TypeError("already locked elsewhere");
    const source = {
      locked: false,
      getReader: () => {
        throw failure;
      },
    } as unknown as ReadableStream<number>;
    await expect(toArray(source)).rejects.toBe(failure);
  });

  it("rejects a non-function callback and leaves the source usable", async () => {
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(forEach(source, null as unknown as () => void))
      .rejects.toBeInstanceOf(TypeError);
    expect(source.locked).toBe(false);
    expect(cancelReasons).toEqual([]);
    await expect(toArray(source)).resolves.toEqual([1, 2]);
  });

  it("rejects non-object options", async () => {
    await expect(toArray(streamFrom([1]), "x" as unknown as ToArrayOptions))
      .rejects.toBeInstanceOf(TypeError);
    await expect(toArray(streamFrom([1]), [] as unknown as ToArrayOptions))
      .rejects.toBeInstanceOf(TypeError);
    await expect(toArray(streamFrom([1]), null as unknown as ToArrayOptions))
      .rejects.toBeInstanceOf(TypeError);
  });

  it("rejects malformed signal shapes", async () => {
    const badSignals: unknown[] = [
      "x",
      null,
      { aborted: "no", addEventListener: () => undefined, removeEventListener: () => undefined },
      { aborted: false, removeEventListener: () => undefined },
      { aborted: false, addEventListener: () => undefined },
    ];
    for (const signal of badSignals) {
      const source = streamFrom([1]);
      await expect(toArray(source, { signal: signal as AbortSignal }))
        .rejects.toBeInstanceOf(TypeError);
      expect(source.locked).toBe(false);
    }
  });

  it("rejects a non-function onCancelError", async () => {
    const source = streamFrom([1]);
    await expect(toArray(source, { onCancelError: 1 as unknown as () => void }))
      .rejects.toBeInstanceOf(TypeError);
    expect(source.locked).toBe(false);
  });

  it("rejects invalid maxItems values", async () => {
    await expect(toArray(streamFrom([1]), { maxItems: "2" as unknown as number }))
      .rejects.toBeInstanceOf(TypeError);
    for (const maxItems of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const source = streamFrom([1]);
      await expect(toArray(source, { maxItems })).rejects.toBeInstanceOf(RangeError);
      expect(source.locked).toBe(false);
    }
  });

  it("validates arguments before checking an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(forEach(source, null as unknown as () => void, { signal: controller.signal }))
      .rejects.toBeInstanceOf(TypeError);
    expect(source.locked).toBe(false);
    expect(cancelReasons).toEqual([]);
  });
});

describe("terminal functions: errors and cancellation failure", () => {
  it("rejects with the source error and does not cancel", async () => {
    const failure = new Error("source failed");
    const cancelReasons: unknown[] = [];
    let controller!: ReadableStreamDefaultController<number>;
    const source = new ReadableStream<number>({
      start(c) {
        controller = c;
        c.enqueue(1);
      },
      cancel(reason) {
        cancelReasons.push(reason);
      },
    });
    const promise = toArray(source);
    controller.error(failure);
    await expect(promise).rejects.toBe(failure);
    expect(cancelReasons).toEqual([]);
    expect(source.locked).toBe(false);
  });

  it("cancels upstream with the callback error and rejects with it", async () => {
    const failure = new Error("callback failed");
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2, 3], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(forEach(source, (chunk) => {
      if (chunk === 2) {
        throw failure;
      }
    })).rejects.toBe(failure);
    await flush();
    expect(cancelReasons).toEqual([failure]);
    expect(source.locked).toBe(false);
  });

  it("cancels upstream with an asynchronous callback rejection", async () => {
    const failure = new Error("async callback failed");
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(some(source, () => Promise.reject<boolean>(failure))).rejects.toBe(failure);
    await flush();
    expect(cancelReasons).toEqual([failure]);
  });

  it("early termination does not wait for cancellation to settle", async () => {
    const source = streamFrom([1, 2, 3], () => new Promise<void>(() => undefined));
    await expect(some(source, chunk => chunk === 1)).resolves.toBe(true);
    expect(source.locked).toBe(false);
  });

  it("cancellation failure on early termination keeps the result and notifies once", async () => {
    const cancelFailure = new Error("cancel failed");
    const onCancelError = vi.fn();
    const source = streamFrom([1, 2, 3], () => Promise.reject(cancelFailure));
    await expect(some(source, chunk => chunk === 1, { onCancelError })).resolves.toBe(true);
    await flush();
    expect(onCancelError).toHaveBeenCalledTimes(1);
    expect(onCancelError).toHaveBeenCalledWith(cancelFailure);
  });

  it("cancellation failure without onCancelError is silently ignored", async () => {
    const source = streamFrom([1, 2], () => Promise.reject(new Error("cancel failed")));
    await expect(every(source, () => false)).resolves.toBe(false);
    await flush();
  });

  it("cancellation failure after a callback error keeps the callback error", async () => {
    const failure = new Error("callback failed");
    const cancelFailure = new Error("cancel failed");
    const onCancelError = vi.fn();
    const source = streamFrom([1, 2], () => Promise.reject(cancelFailure));
    await expect(forEach(source, () => {
      throw failure;
    }, { onCancelError })).rejects.toBe(failure);
    await flush();
    expect(onCancelError).toHaveBeenCalledTimes(1);
    expect(onCancelError).toHaveBeenCalledWith(cancelFailure);
  });

  it("a synchronously throwing reader.cancel is reported to onCancelError", async () => {
    const cancelFailure = new Error("cancel threw");
    const onCancelError = vi.fn();
    const results: ReadableStreamReadResult<number>[] = [{ done: false, value: 1 }];
    const source = fakeSource({
      read: () => Promise.resolve(results.shift()!),
      cancel: () => {
        throw cancelFailure;
      },
      releaseLock: () => undefined,
    });
    await expect(some(source, () => true, { onCancelError })).resolves.toBe(true);
    expect(onCancelError).toHaveBeenCalledTimes(1);
    expect(onCancelError).toHaveBeenCalledWith(cancelFailure);
  });

  it("throwing and rejecting onCancelError callbacks are swallowed", async () => {
    const cancelFailure = new Error("cancel failed");
    const throwing = streamFrom([1, 2], () => Promise.reject(cancelFailure));
    await expect(some(throwing, () => true, {
      onCancelError: () => {
        throw new Error("notify failed");
      },
    })).resolves.toBe(true);
    const rejecting = streamFrom([1, 2], () => Promise.reject(cancelFailure));
    const rejectingNotify = (() => Promise.reject(
      new Error("notify rejected"),
    )) as unknown as () => void;
    await expect(some(rejecting, () => true, {
      onCancelError: rejectingNotify,
    })).resolves.toBe(true);
    await flush();
  });
});

describe("toArray maxItems", () => {
  it("succeeds with exactly maxItems chunks", async () => {
    await expect(toArray(streamFrom([1, 2]), { maxItems: 2 })).resolves.toEqual([1, 2]);
  });

  it("rejects with RangeError on the (maxItems + 1)-th chunk and cancels with it", async () => {
    const cancelReasons: unknown[] = [];
    // Not closed up front, so the cancellation reaches the underlying source.
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
        controller.enqueue(2);
        controller.enqueue(3);
      },
      cancel(reason) {
        cancelReasons.push(reason);
      },
    });
    const promise = toArray(source, { maxItems: 2 });
    await expect(promise).rejects.toBeInstanceOf(RangeError);
    await flush();
    expect(cancelReasons).toHaveLength(1);
    expect(cancelReasons[0]).toBeInstanceOf(RangeError);
    expect(source.locked).toBe(false);
  });
});

describe("terminal functions: abort", () => {
  it("an already-aborted signal rejects with its reason, reads nothing, and cancels", async () => {
    const controller = new AbortController();
    const reason = new Error("already aborted");
    controller.abort(reason);
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (cancelReason) => {
      cancelReasons.push(cancelReason);
    });
    const callback = vi.fn();
    await expect(forEach(source, callback, { signal: controller.signal })).rejects.toBe(reason);
    expect(callback).not.toHaveBeenCalled();
    await flush();
    expect(cancelReasons).toEqual([reason]);
    expect(source.locked).toBe(false);
  });

  it("abort during a pending read rejects with the reason and cancels upstream", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted while reading");
    const cancelReasons: unknown[] = [];
    const source = hangingStream((cancelReason) => {
      cancelReasons.push(cancelReason);
    });
    const promise = toArray(source, { signal: controller.signal });
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    await flush();
    expect(cancelReasons).toEqual([reason]);
    expect(source.locked).toBe(false);
  });

  it("abort during a pending read reports cancellation failure to onCancelError", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted while reading");
    const cancelFailure = new Error("cancel failed");
    const onCancelError = vi.fn();
    const source = hangingStream(() => Promise.reject(cancelFailure));
    const promise = toArray(source, { signal: controller.signal, onCancelError });
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    await flush();
    expect(onCancelError).toHaveBeenCalledTimes(1);
    expect(onCancelError).toHaveBeenCalledWith(cancelFailure);
    expect(source.locked).toBe(false);
  });

  it("abort during a pending read still releases the lock when the read rejects", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted while reading");
    let rejectRead!: (error: unknown) => void;
    const releaseLock = vi.fn();
    const source = fakeSource({
      read: () => new Promise<ReadableStreamReadResult<number>>((_resolve, reject) => {
        rejectRead = reject;
      }),
      cancel: () => {
        rejectRead(new Error("read failed after cancel"));
        return Promise.resolve();
      },
      releaseLock,
    });
    const promise = toArray(source, { signal: controller.signal });
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    await flush();
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it("abort during an asynchronous callback rejects immediately and discards its result", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted during callback");
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (cancelReason) => {
      cancelReasons.push(cancelReason);
    });
    let rejectCallback!: (error: unknown) => void;
    const callback = vi.fn(() => new Promise<void>((_resolve, reject) => {
      rejectCallback = reject;
    }));
    const promise = forEach(source, callback, { signal: controller.signal });
    await flush();
    expect(callback).toHaveBeenCalledTimes(1);
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    expect(source.locked).toBe(false);
    // The callback's late rejection must not surface or change the outcome.
    rejectCallback(new Error("late callback failure"));
    await flush();
    expect(callback).toHaveBeenCalledTimes(1);
    expect(cancelReasons).toEqual([reason]);
  });

  it("a callback that aborts and then throws rejects with the abort reason", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted in callback");
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (cancelReason) => {
      cancelReasons.push(cancelReason);
    });
    await expect(forEach(source, () => {
      controller.abort(reason);
      throw new Error("callback failure after abort");
    }, { signal: controller.signal })).rejects.toBe(reason);
    await flush();
    expect(cancelReasons).toEqual([reason]);
    expect(source.locked).toBe(false);
  });

  it("abort after completion has no effect and the listener is removed", async () => {
    const controller = new AbortController();
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(toArray(source, { signal: controller.signal })).resolves.toEqual([1]);
    controller.abort(new Error("too late"));
    await flush();
    expect(cancelReasons).toEqual([]);
  });

  it("an abort raised reentrantly during early-termination cancel keeps the result", async () => {
    const controller = new AbortController();
    const source = streamFrom([1, 2], () => {
      controller.abort(new Error("reentrant abort"));
    });
    await expect(some(source, () => true, { signal: controller.signal })).resolves.toBe(true);
    await flush();
    expect(source.locked).toBe(false);
  });

  it("an abort raised reentrantly during error cancel keeps the callback error", async () => {
    const controller = new AbortController();
    const failure = new Error("callback failed");
    const source = streamFrom([1, 2], () => {
      controller.abort(new Error("reentrant abort"));
    });
    await expect(forEach(source, () => {
      throw failure;
    }, { signal: controller.signal })).rejects.toBe(failure);
    await flush();
  });

  it("a synchronously throwing read rejects and releases the lock", async () => {
    const failure = new Error("read threw");
    const releaseLock = vi.fn();
    const source = fakeSource({
      read: () => {
        throw failure;
      },
      cancel: () => Promise.resolve(),
      releaseLock,
    });
    await expect(toArray(source)).rejects.toBe(failure);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it("a read that aborts and then throws rejects with the abort reason", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted in read");
    const releaseLock = vi.fn();
    const source = fakeSource({
      read: () => {
        controller.abort(reason);
        throw new Error("read failure after abort");
      },
      cancel: () => Promise.resolve(),
      releaseLock,
    });
    await expect(toArray(source, { signal: controller.signal })).rejects.toBe(reason);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });
});

describe("terminal functions: review follow-up regressions", () => {
  it("rejects an undefined callback for every callback-taking function, leaving the source untouched", async () => {
    const controller = new AbortController();
    controller.abort(new Error("already aborted"));
    for (const make of [
      (source: ReadableStream<number>) => forEach(source, undefined as unknown as () => void),
      (source: ReadableStream<number>) => reduce(
        source,
        undefined as unknown as (acc: number, chunk: number) => number,
        0,
      ),
      (source: ReadableStream<number>) => some(source, undefined as unknown as () => boolean),
      (source: ReadableStream<number>) => every(source, undefined as unknown as () => boolean),
      (source: ReadableStream<number>) => find(source, undefined as unknown as () => boolean),
    ]) {
      for (const items of [[], [1, 2]]) {
        const cancelReasons: unknown[] = [];
        const source = streamFrom(items, (reason) => {
          cancelReasons.push(reason);
        });
        await expect(make(source)).rejects.toBeInstanceOf(TypeError);
        expect(source.locked).toBe(false);
        expect(cancelReasons).toEqual([]);
        await expect(toArray(source)).resolves.toEqual(items);
      }
    }
    // Validation also wins over an already-aborted signal.
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1], (reason) => {
      cancelReasons.push(reason);
    });
    await expect(some(source, undefined as unknown as () => boolean, {
      signal: controller.signal,
    })).rejects.toBeInstanceOf(TypeError);
    expect(source.locked).toBe(false);
    expect(cancelReasons).toEqual([]);
  });

  it("a synchronous abort after calling with a buffered stream rejects without invoking the callback", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted immediately");
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (cancelReason) => {
      cancelReasons.push(cancelReason);
    });
    const promise = toArray(source, { signal: controller.signal });
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    await flush();
    expect(cancelReasons).toEqual([reason]);
    expect(source.locked).toBe(false);

    const controller2 = new AbortController();
    const callback = vi.fn();
    const promise2 = forEach(streamFrom([1, 2]), callback, { signal: controller2.signal });
    controller2.abort(reason);
    await expect(promise2).rejects.toBe(reason);
    expect(callback).not.toHaveBeenCalled();
  });

  it("abort after an early-termination outcome resolves discards it and cancels only once", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted after outcome");
    const cancelFailure = new Error("cancel failed");
    const cancelReasons: unknown[] = [];
    const onCancelError = vi.fn();
    const source = streamFrom([1, 2], (cancelReason) => {
      cancelReasons.push(cancelReason);
      return Promise.reject(cancelFailure);
    });
    let resolvePredicate!: (value: boolean) => void;
    const predicate = vi.fn(() => new Promise<boolean>((resolve) => {
      resolvePredicate = resolve;
    }));
    const promise = some(source, predicate, { signal: controller.signal, onCancelError });
    await flush();
    expect(predicate).toHaveBeenCalledTimes(1);
    resolvePredicate(true);
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    await flush();
    expect(cancelReasons).toEqual([reason]);
    expect(onCancelError).toHaveBeenCalledTimes(1);
    expect(onCancelError).toHaveBeenCalledWith(cancelFailure);
    expect(source.locked).toBe(false);
  });

  it("does not wait for a never-settling cancellation on abort, callback error, or maxItems overflow", async () => {
    const never = () => new Promise<void>(() => undefined);
    const controller = new AbortController();
    const reason = new Error("already aborted");
    controller.abort(reason);
    await expect(toArray(streamFrom([1], never), { signal: controller.signal }))
      .rejects.toBe(reason);
    const failure = new Error("callback failed");
    await expect(forEach(streamFrom([1, 2], never), () => {
      throw failure;
    })).rejects.toBe(failure);
    const source = new ReadableStream<number>({
      start(controller2) {
        controller2.enqueue(1);
        controller2.enqueue(2);
      },
      cancel: never,
    });
    await expect(toArray(source, { maxItems: 1 })).rejects.toBeInstanceOf(RangeError);
  });

  it("reports cancellation failure on already-aborted, maxItems, and callback-abort paths", async () => {
    const cancelFailure = new Error("cancel failed");
    const failing = () => Promise.reject(cancelFailure);

    const controller = new AbortController();
    const reason = new Error("already aborted");
    controller.abort(reason);
    const onCancelError1 = vi.fn();
    await expect(toArray(streamFrom([1], failing), {
      signal: controller.signal,
      onCancelError: onCancelError1,
    })).rejects.toBe(reason);
    await flush();
    expect(onCancelError1).toHaveBeenCalledTimes(1);
    expect(onCancelError1).toHaveBeenCalledWith(cancelFailure);

    const onCancelError2 = vi.fn();
    const source = new ReadableStream<number>({
      start(controller2) {
        controller2.enqueue(1);
        controller2.enqueue(2);
      },
      cancel: failing,
    });
    await expect(toArray(source, { maxItems: 1, onCancelError: onCancelError2 }))
      .rejects.toBeInstanceOf(RangeError);
    await flush();
    expect(onCancelError2).toHaveBeenCalledTimes(1);
    expect(onCancelError2).toHaveBeenCalledWith(cancelFailure);

    const controller3 = new AbortController();
    const reason3 = new Error("aborted during callback");
    const onCancelError3 = vi.fn();
    let resolveCallback!: () => void;
    const promise = forEach(streamFrom([1, 2], failing), () => new Promise<void>((resolve) => {
      resolveCallback = resolve;
    }), { signal: controller3.signal, onCancelError: onCancelError3 });
    await flush();
    controller3.abort(reason3);
    await expect(promise).rejects.toBe(reason3);
    await flush();
    expect(onCancelError3).toHaveBeenCalledTimes(1);
    expect(onCancelError3).toHaveBeenCalledWith(cancelFailure);
    resolveCallback();
    await flush();
  });

  it("notifies onCancelError after the promise has settled when cancellation fails late", async () => {
    const cancelFailure = new Error("late cancel failure");
    let rejectCancel!: (error: unknown) => void;
    const onCancelError = vi.fn();
    const source = streamFrom([1, 2], () => new Promise<void>((_resolve, reject) => {
      rejectCancel = reject;
    }));
    await expect(some(source, () => true, { onCancelError })).resolves.toBe(true);
    expect(onCancelError).not.toHaveBeenCalled();
    rejectCancel(cancelFailure);
    await flush();
    expect(onCancelError).toHaveBeenCalledTimes(1);
    expect(onCancelError).toHaveBeenCalledWith(cancelFailure);
  });

  it("removes the abort listener on completion, early termination, and error paths", async () => {
    for (const run of [
      (source: ReadableStream<number>, signal: AbortSignal) => toArray(source, { signal }),
      (source: ReadableStream<number>, signal: AbortSignal) => some(source, () => true, { signal }),
      (source: ReadableStream<number>, signal: AbortSignal) => forEach(source, () => {
        throw new Error("callback failed");
      }, { signal }),
    ]) {
      const addEventListener = vi.fn();
      const removeEventListener = vi.fn();
      const signal = {
        aborted: false,
        reason: undefined,
        addEventListener,
        removeEventListener,
      } as unknown as AbortSignal;
      await run(streamFrom([1, 2]), signal).catch(() => undefined);
      expect(addEventListener).toHaveBeenCalledTimes(1);
      expect(removeEventListener).toHaveBeenCalledTimes(1);
      expect(removeEventListener.mock.calls[0]?.[1]).toBe(addEventListener.mock.calls[0]?.[1]);
    }
  });

  it("a late true resolution after abort during a predicate does not change the outcome", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted during predicate");
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (cancelReason) => {
      cancelReasons.push(cancelReason);
    });
    let resolvePredicate!: (value: boolean) => void;
    const promise = some(source, () => new Promise<boolean>((resolve) => {
      resolvePredicate = resolve;
    }), { signal: controller.signal });
    await flush();
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    resolvePredicate(true);
    await flush();
    expect(cancelReasons).toEqual([reason]);
    expect(source.locked).toBe(false);
  });

  it("accepts a structural signal and preserves a falsy abort reason", async () => {
    let listener: (() => void) | undefined;
    const signal = {
      aborted: false,
      reason: 0,
      addEventListener: (_type: string, fn: () => void) => {
        listener = fn;
      },
      removeEventListener: () => undefined,
    } as unknown as AbortSignal;
    const promise = toArray(hangingStream(), { signal });
    (signal as { aborted: boolean }).aborted = true;
    listener?.();
    await expect(promise).rejects.toBe(0);
  });

  it("cancels maxItems overflow with the same RangeError instance it rejects with", async () => {
    const cancelReasons: unknown[] = [];
    const source = new ReadableStream<number>({
      start(controller) {
        controller.enqueue(1);
        controller.enqueue(2);
      },
      cancel(reason) {
        cancelReasons.push(reason);
      },
    });
    const error = await toArray(source, { maxItems: 1 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RangeError);
    await flush();
    expect(cancelReasons).toEqual([error]);
  });

  it("normalizes throwing source/signal getters to TypeError", async () => {
    const badSource = {
      get locked(): boolean {
        throw new Error("locked getter");
      },
      getReader: () => undefined,
    } as unknown as ReadableStream<number>;
    await expect(toArray(badSource)).rejects.toBeInstanceOf(TypeError);

    const badSignal = {
      get aborted(): boolean {
        throw new Error("aborted getter");
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } as unknown as AbortSignal;
    const source = streamFrom([1]);
    await expect(toArray(source, { signal: badSignal })).rejects.toBeInstanceOf(TypeError);
    expect(source.locked).toBe(false);
  });

  it("does not leak the lock when signal accessors or addEventListener throw after reader acquisition", async () => {
    let abortedReads = 0;
    const flakySignal = {
      get aborted(): boolean {
        abortedReads++;
        if (abortedReads > 1) {
          throw new Error("aborted getter failed later");
        }
        return false;
      },
      reason: undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } as unknown as AbortSignal;
    const source1 = streamFrom([1]);
    await expect(toArray(source1, { signal: flakySignal }))
      .rejects.toThrow("aborted getter failed later");
    expect(source1.locked).toBe(false);

    const throwingSignal = {
      aborted: false,
      reason: undefined,
      addEventListener: () => {
        throw new Error("addEventListener failed");
      },
      removeEventListener: () => undefined,
    } as unknown as AbortSignal;
    const source2 = streamFrom([1]);
    await expect(toArray(source2, { signal: throwingSignal }))
      .rejects.toThrow("addEventListener failed");
    expect(source2.locked).toBe(false);
  });

  it("reads each option property exactly once", async () => {
    const reads = { signal: 0, onCancelError: 0, maxItems: 0 };
    const options = {
      get signal() {
        reads.signal++;
        return undefined;
      },
      get onCancelError() {
        reads.onCancelError++;
        return undefined;
      },
      get maxItems() {
        reads.maxItems++;
        return 2;
      },
    } as unknown as ToArrayOptions;
    await expect(toArray(streamFrom([1]), options)).resolves.toEqual([1]);
    expect(reads).toEqual({ signal: 1, onCancelError: 1, maxItems: 1 });
  });

  it("a throwing releaseLock does not mask the determined result", async () => {
    const source = fakeSource({
      read: () => Promise.resolve({ done: true, value: undefined }),
      cancel: () => Promise.resolve(),
      releaseLock: () => {
        throw new Error("releaseLock failed");
      },
    });
    await expect(toArray(source)).resolves.toEqual([]);
  });

  it("type-level: annotated reduce accumulator and asynchronous find predicate", async () => {
    const groups = await reduce(streamFrom([1, 2]), (acc, chunk) => {
      acc.push([chunk]);
      return acc;
    }, [] as number[][]);
    expectTypeOf(groups).toEqualTypeOf<number[][]>();
    const found = find(streamFrom([1, 2]), async (chunk) => {
      await Promise.resolve();
      return chunk === 2;
    });
    expectTypeOf(found).toEqualTypeOf<Promise<number | undefined>>();
    await expect(found).resolves.toBe(2);
  });
});

describe("terminal functions: abort in the microtask gap", () => {
  it("abort queued after an early-termination outcome settles still wins, cancelling once", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted in microtask gap");
    const cancelReasons: unknown[] = [];
    const source = streamFrom([1, 2], (cancelReason) => {
      cancelReasons.push(cancelReason);
    });
    let resolvePredicate!: (value: boolean) => void;
    const promise = some(source, () => new Promise<boolean>((resolve) => {
      resolvePredicate = resolve;
    }), { signal: controller.signal });
    await flush();
    resolvePredicate(true);
    queueMicrotask(() => {
      controller.abort(reason);
    });
    await expect(promise).rejects.toBe(reason);
    await flush();
    expect(cancelReasons).toEqual([reason]);
    expect(source.locked).toBe(false);
  });
});
