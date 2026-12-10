import { describe, expect, it } from "vitest";
import { DigestTransformStream, digest } from "./DigestTransformStream.js";
import { crc32 } from "./algorithms/crc32.js";
import { sha256 } from "./algorithms/sha256.js";
import type { DigestAlgorithm } from "./types.js";

const textEncoder = new TextEncoder();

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

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

describe("DigestTransformStream", () => {
  it("passes bytes through unchanged while computing the digest", async () => {
    const stream = new DigestTransformStream(sha256());
    const input = [textEncoder.encode("hello "), textEncoder.encode("world")];
    const out = await collect(streamFrom(input).pipeThrough(stream));
    expect(concat(out)).toEqual(textEncoder.encode("hello world"));
    const expected = new Uint8Array(await crypto.subtle.digest("SHA-256", textEncoder.encode("hello world")));
    await expect(stream.digest).resolves.toEqual(expected);
  });

  it("resolves the digest for an empty stream and supports the digest() shorthand", async () => {
    const stream = digest(crc32());
    expect(stream).toBeInstanceOf(DigestTransformStream);
    await collect(streamFrom<Uint8Array>([]).pipeThrough(stream));
    await expect(stream.digest).resolves.toEqual(new Uint8Array([0, 0, 0, 0]));
  });

  it("normalizes ArrayBuffer, DataView, and other view chunks to Uint8Array output", async () => {
    const stream = new DigestTransformStream(crc32());
    const backing = new Uint8Array([9, 1, 2, 3, 9]);
    const chunks: AllowSharedBufferSource[] = [
      new DataView(backing.buffer, 1, 3),
      new Uint8Array([4, 5]).buffer,
      new Uint16Array([0x0606]),
    ];
    const out = await collect(streamFrom(chunks).pipeThrough(stream));
    for (const chunk of out) {
      expect(Object.getPrototypeOf(chunk)).toBe(Uint8Array.prototype);
    }
    expect(concat(out)).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 6]));
    const hasher = crc32().create();
    hasher.update(new Uint8Array([1, 2, 3, 4, 5, 6, 6]));
    await expect(stream.digest).resolves.toEqual(hasher.digest());
  });

  it("hashes the original bytes even when downstream mutates a passed-through chunk", async () => {
    const stream = new DigestTransformStream(crc32());
    const source = streamFrom([new Uint8Array([1, 2, 3])]).pipeThrough(stream);
    const mutated = source.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        chunk.fill(0xff);
        controller.enqueue(chunk);
      },
    }));
    await collect(mutated);
    const hasher = crc32().create();
    hasher.update(new Uint8Array([1, 2, 3]));
    await expect(stream.digest).resolves.toEqual(hasher.digest());
  });

  it("rejects the digest with a TypeError for non-BufferSource chunks and errors the stream", async () => {
    const stream = new DigestTransformStream(sha256());
    const bad = streamFrom(["not-bytes" as unknown as Uint8Array]).pipeThrough(stream);
    await expect(collect(bad)).rejects.toBeInstanceOf(TypeError);
    await expect(stream.digest).rejects.toBeInstanceOf(TypeError);
  });

  it("rejects the digest with the same reason when the source errors", async () => {
    const reason = new Error("source failure");
    const stream = new DigestTransformStream(sha256());
    const failing = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("partial"));
        controller.error(reason);
      },
    });
    await expect(collect(failing.pipeThrough(stream))).rejects.toBe(reason);
    await expect(stream.digest).rejects.toBe(reason);
  });

  it("rejects the digest with the same reason when the writable side is aborted", async () => {
    const reason = new Error("abort write side");
    const stream = new DigestTransformStream(sha256());
    const writer = stream.writable.getWriter();
    writer.closed.catch(() => undefined);
    const reader = stream.readable.getReader();
    reader.closed.catch(() => undefined);
    const writePromise = writer.write(textEncoder.encode("data"));
    await reader.read();
    await writePromise;
    await writer.abort(reason);
    await expect(stream.digest).rejects.toBe(reason);
    await expect(reader.read()).rejects.toBe(reason);
  });

  it("rejects the digest with the cancellation reason when the readable side is cancelled", async () => {
    const reason = new Error("stop reading");
    const stream = new DigestTransformStream(sha256());
    const writer = stream.writable.getWriter();
    writer.closed.catch(() => undefined);
    const reader = stream.readable.getReader();
    const writePromise = writer.write(textEncoder.encode("data"));
    await reader.read();
    await writePromise;
    await reader.cancel(reason);
    await expect(stream.digest).rejects.toBe(reason);
  });

  it("rejects the digest with a synthesized Error when cancelled without a reason", async () => {
    const stream = new DigestTransformStream(sha256());
    const writer = stream.writable.getWriter();
    writer.closed.catch(() => undefined);
    const reader = stream.readable.getReader();
    const writePromise = writer.write(textEncoder.encode("data"));
    await reader.read();
    await writePromise;
    await reader.cancel();
    const rejection = await stream.digest.then(
      () => null,
      (error: unknown) => error,
    );
    expect(rejection).toBeInstanceOf(Error);
    expect((rejection as Error).message).toContain("cancelled");
  });

  it("does not produce an unhandled rejection when nobody awaits the digest", async () => {
    const reason = new Error("unobserved failure");
    const seen: unknown[] = [];
    const listener = (rejectionReason: unknown): void => {
      seen.push(rejectionReason);
    };
    interface ProcessLike {
      on(event: "unhandledRejection", listener: (reason: unknown) => void): void
      off(event: "unhandledRejection", listener: (reason: unknown) => void): void
    }
    const proc = (globalThis as unknown as { process: ProcessLike }).process;
    proc.on("unhandledRejection", listener);
    try {
      const stream = new DigestTransformStream(sha256());
      const writer = stream.writable.getWriter();
      writer.closed.catch(() => undefined);
      const reader = stream.readable.getReader();
      reader.closed.catch(() => undefined);
      await writer.abort(reason);
      await delay(30);
      expect(seen).not.toContain(reason);
    }
    finally {
      proc.off("unhandledRejection", listener);
    }
  });

  it("calls onDigest exactly once with an independent copy of the digest", async () => {
    const received: Uint8Array[] = [];
    const stream = new DigestTransformStream(crc32(), {
      onDigest(digestBytes) {
        received.push(digestBytes);
      },
    });
    await collect(streamFrom([textEncoder.encode("123456789")]).pipeThrough(stream));
    const resolved = await stream.digest;
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(new Uint8Array([0xcb, 0xf4, 0x39, 0x26]));
    expect(received[0]).not.toBe(resolved);
    received[0]!.fill(0);
    expect(resolved).toEqual(new Uint8Array([0xcb, 0xf4, 0x39, 0x26]));
  });

  it("errors the stream and rejects the digest when onDigest throws", async () => {
    const reason = new Error("onDigest failure");
    const stream = new DigestTransformStream(crc32(), {
      onDigest() {
        throw reason;
      },
    });
    await expect(collect(streamFrom([textEncoder.encode("x")]).pipeThrough(stream))).rejects.toBe(reason);
    await expect(stream.digest).rejects.toBe(reason);
  });

  it("settles the digest by the flush outcome even if the readable is cancelled during async onDigest", async () => {
    let markEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const stream = new DigestTransformStream(crc32(), {
      async onDigest() {
        markEntered();
        await delay(50);
      },
    });
    const writer = stream.writable.getWriter();
    writer.closed.catch(() => undefined);
    const reader = stream.readable.getReader();
    reader.closed.catch(() => undefined);
    const writePromise = writer.write(textEncoder.encode("123456789"));
    const first = await reader.read();
    await writePromise;
    expect(first.value).toEqual(textEncoder.encode("123456789"));
    const closePromise = writer.close().catch(() => undefined);
    await entered;
    await reader.cancel(new Error("cancel during flush"));
    await expect(stream.digest).resolves.toEqual(new Uint8Array([0xcb, 0xf4, 0x39, 0x26]));
    await closePromise;
  });

  it("rejects the digest when a custom algorithm's hasher fails during flush", async () => {
    const reason = new Error("hasher failure");
    const failing: DigestAlgorithm = {
      name: "failing",
      byteLength: 0,
      create() {
        return {
          update() {},
          digest() {
            throw reason;
          },
        };
      },
    };
    const stream = new DigestTransformStream(failing);
    await expect(collect(streamFrom([new Uint8Array([1])]).pipeThrough(stream))).rejects.toBe(reason);
    await expect(stream.digest).rejects.toBe(reason);
  });

  it("forwards queuing strategies to the underlying TransformStream", async () => {
    const stream = new DigestTransformStream(sha256(), {
      writableStrategy: { highWaterMark: 2 },
      readableStrategy: { highWaterMark: 2 },
    });
    const out = await collect(streamFrom([textEncoder.encode("abc")]).pipeThrough(stream));
    expect(concat(out)).toEqual(textEncoder.encode("abc"));
    await expect(stream.digest).resolves.toHaveLength(32);
  });
});
