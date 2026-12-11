import { describe, expect, it } from "vitest";
import {
  chunk,
  concat,
  ChunkTransformStream,
  distinctUntilChanged,
  DistinctUntilChangedTransformStream,
  drop,
  DropTransformStream,
  dropWhile,
  DropWhileTransformStream,
  every,
  filter,
  FilterTransformStream,
  find,
  flatMap,
  FlatMapTransformStream,
  forEach,
  map,
  MapTransformStream,
  reduce,
  scan,
  ScanTransformStream,
  slidingWindow,
  SlidingWindowTransformStream,
  some,
  take,
  TakeTransformStream,
  takeWhile,
  TakeWhileTransformStream,
  tap,
  TapTransformStream,
  toArray,
  unique,
  UniqueTransformStream,
  zip,
} from "./index.js";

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

  it("exposes shorthand factory functions returning matching TransformStream instances", async () => {
    expect(map((v: number) => v)).toBeInstanceOf(MapTransformStream);
    expect(filter((v: number) => v > 0)).toBeInstanceOf(FilterTransformStream);
    expect(take<number>(1)).toBeInstanceOf(TakeTransformStream);
    expect(takeWhile((v: number) => v > 0)).toBeInstanceOf(TakeWhileTransformStream);
    expect(drop<number>(1)).toBeInstanceOf(DropTransformStream);
    expect(dropWhile((v: number) => v < 0)).toBeInstanceOf(DropWhileTransformStream);
    expect(flatMap((v: number) => [v])).toBeInstanceOf(FlatMapTransformStream);
    expect(scan((acc: number, v: number) => acc + v, 0)).toBeInstanceOf(ScanTransformStream);
    expect(tap((_v: number) => {})).toBeInstanceOf(TapTransformStream);
    expect(chunk<number>(2)).toBeInstanceOf(ChunkTransformStream);
    expect(unique<number>()).toBeInstanceOf(UniqueTransformStream);
    expect(distinctUntilChanged<number>()).toBeInstanceOf(DistinctUntilChangedTransformStream);
    expect(slidingWindow<number>(2)).toBeInstanceOf(SlidingWindowTransformStream);

    const seen: number[] = [];
    const result = await collect(
      streamFrom([-2, -1, 0, 1, 2, 3, 4, 5])
        .pipeThrough(dropWhile(v => v < 0))
        .pipeThrough(filter(v => v > 0))
        .pipeThrough(drop(1))
        .pipeThrough(takeWhile(v => v < 5))
        .pipeThrough(tap((v) => {
          seen.push(v);
        }))
        .pipeThrough(scan((acc, v) => acc + v, 0))
        .pipeThrough(map(v => v * 10))
        .pipeThrough(flatMap(v => [v, v + 1]))
        .pipeThrough(take(5))
        .pipeThrough(chunk(2)),
    );

    expect(seen).toEqual([2, 3, 4]);
    expect(result).toEqual([[20, 21], [50, 51], [90]]);
  });

  it("exposes terminal functions that consume a source stream", async () => {
    await expect(toArray(streamFrom([1, 2, 3]).pipeThrough(map(v => v * 2))))
      .resolves.toEqual([2, 4, 6]);
    const seen: number[] = [];
    await forEach(streamFrom([1, 2]), (v) => {
      seen.push(v);
    });
    expect(seen).toEqual([1, 2]);
    await expect(reduce(streamFrom([1, 2, 3]), (acc, v) => acc + v, 0)).resolves.toBe(6);
    await expect(some(streamFrom([1, 2]), v => v === 2)).resolves.toBe(true);
    await expect(every(streamFrom([1, 2]), v => v > 0)).resolves.toBe(true);
    await expect(find(streamFrom([1, 2]), v => v === 2)).resolves.toBe(2);
  });

  it("exposes multi-input functions that combine source streams", async () => {
    await expect(collect(zip([streamFrom([1, 2, 3]), streamFrom(["a", "b"])])))
      .resolves.toEqual([[1, "a"], [2, "b"]]);
    await expect(collect(concat([streamFrom([1, 2]), streamFrom<number>([]), streamFrom([3])])))
      .resolves.toEqual([1, 2, 3]);
  });
});
