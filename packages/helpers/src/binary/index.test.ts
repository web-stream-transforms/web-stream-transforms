import { describe, expect, it } from "vitest";
import {
  BinaryChunkTransformStream,
  BinaryDropTransformStream,
  BinarySplitTransformStream,
  BinaryTakeTransformStream,
  chunk,
  drop,
  split,
  take,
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

describe("@web-stream-transforms/helpers/binary", () => {
  it("composes drop, take, chunk, and split binary transforms", async () => {
    const payload = new Uint8Array([0xff, 0xff, 1, 2, 0, 3, 4, 5, 0, 99]);
    const records = await collect(
      streamFrom([payload.subarray(0, 4), payload.subarray(4)])
        .pipeThrough(new BinaryDropTransformStream(2))
        .pipeThrough(new BinaryTakeTransformStream(7))
        .pipeThrough(new BinaryChunkTransformStream(3))
        .pipeThrough(new BinarySplitTransformStream(new Uint8Array([0]))),
    );

    expect(records).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]);
  });

  it("exposes shorthand factory functions returning matching binary TransformStream instances", async () => {
    expect(chunk(3)).toBeInstanceOf(BinaryChunkTransformStream);
    expect(take(7)).toBeInstanceOf(BinaryTakeTransformStream);
    expect(drop(2)).toBeInstanceOf(BinaryDropTransformStream);
    expect(split(new Uint8Array([0]))).toBeInstanceOf(BinarySplitTransformStream);

    const payload = new Uint8Array([0xff, 0xff, 1, 2, 0, 3, 4, 5, 0, 99]);
    const records = await collect(
      streamFrom([payload.subarray(0, 4), payload.subarray(4)])
        .pipeThrough(drop(2))
        .pipeThrough(take(7))
        .pipeThrough(chunk(3))
        .pipeThrough(split(new Uint8Array([0]))),
    );

    expect(records).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]);
  });
});
