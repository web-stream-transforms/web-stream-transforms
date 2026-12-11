import { describe, expect, it } from "vitest";
import {
  chunk,
  ChunkTransformStream,
  distinctUntilChanged,
  DistinctUntilChangedTransformStream,
  drop,
  DropTransformStream,
  dropWhile,
  DropWhileTransformStream,
  filter,
  FilterTransformStream,
  flatMap,
  FlatMapTransformStream,
  map,
  MapTransformStream,
  scan,
  ScanTransformStream,
  slidingWindow,
  SlidingWindowTransformStream,
  take,
  TakeTransformStream,
  takeWhile,
  TakeWhileTransformStream,
  tap,
  TapTransformStream,
  unique,
  UniqueTransformStream,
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
});
