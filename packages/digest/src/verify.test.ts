import { describe, expect, it } from "vitest";
import { sha256 } from "./algorithms/sha256.js";
import { hmac } from "./hmac.js";
import { DigestMismatchError, VerifyTransformStream, timingSafeEqual, verify } from "./verify.js";

const textEncoder = new TextEncoder();
// SHA-256("abc")
const ABC_DIGEST = Uint8Array.from(
  Buffer.from("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "hex"),
);

function sourceOf(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array[]> {
  const chunks: Uint8Array[] = [];
  await stream.pipeTo(new WritableStream<Uint8Array>({
    write(chunk) {
      chunks.push(chunk);
    },
  }));
  return chunks;
}

describe("timingSafeEqual", () => {
  it("compares equal and unequal inputs", () => {
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([9, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1, 2, 9]), new Uint8Array([1, 2, 3]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array(0), new Uint8Array(0))).toBe(true);
  });

  it("returns false for different lengths instead of throwing", () => {
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array(0), new Uint8Array([1]))).toBe(false);
  });

  it("accepts other buffer sources and rejects invalid types", () => {
    const view = new DataView(new ArrayBuffer(2));
    view.setUint8(0, 1);
    view.setUint8(1, 2);
    expect(timingSafeEqual(view, new Uint8Array([1, 2]))).toBe(true);
    expect(() => timingSafeEqual("abc" as never, new Uint8Array(3))).toThrow(TypeError);
    expect(() => timingSafeEqual(new Uint8Array(3), null as never)).toThrow(TypeError);
  });
});

describe("VerifyTransformStream", () => {
  it("passes chunks through and resolves on a match", async () => {
    const stream = new VerifyTransformStream(sha256(), ABC_DIGEST);
    const chunks = await collect(
      sourceOf([textEncoder.encode("a"), textEncoder.encode("bc")]).pipeThrough(stream),
    );
    expect(chunks.map(chunk => new TextDecoder().decode(chunk))).toEqual(["a", "bc"]);
  });

  it("rejects with DigestMismatchError on first- and last-byte mismatches", async () => {
    for (const index of [0, 31]) {
      const expected = ABC_DIGEST.slice();
      expected[index] = expected[index]! ^ 0xff;
      const stream = verify(sha256(), expected);
      const received: Uint8Array[] = [];
      const piping = sourceOf([textEncoder.encode("abc")]).pipeThrough(stream)
        .pipeTo(new WritableStream<Uint8Array>({
          write(chunk) {
            received.push(chunk);
          },
        }));
      await expect(piping).rejects.toBeInstanceOf(DigestMismatchError);
      // Documented behavior: data has already flowed downstream by the
      // time the mismatch is known.
      expect(received).toHaveLength(1);
    }
  });

  it("error carries the algorithm name but no digest values", async () => {
    const stream = verify(hmac(sha256(), new Uint8Array([1])), new Uint8Array(32));
    const error: unknown = await sourceOf([textEncoder.encode("abc")])
      .pipeThrough(stream)
      .pipeTo(new WritableStream<Uint8Array>())
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(DigestMismatchError);
    const mismatch = error as DigestMismatchError;
    expect(mismatch.name).toBe("DigestMismatchError");
    expect(mismatch.algorithm).toBe("hmac-sha256");
    expect(mismatch.message).toBe("Digest mismatch");
    expect(Object.values(mismatch)).not.toContainEqual(expect.any(Uint8Array));
  });

  it("validates the expected value in the constructor", () => {
    expect(() => new VerifyTransformStream(sha256(), new Uint8Array(31))).toThrow(RangeError);
    expect(() => new VerifyTransformStream(sha256(), new Uint8Array(33))).toThrow(RangeError);
    expect(() => new VerifyTransformStream(sha256(), "abc" as never)).toThrow(TypeError);
    expect(() => new VerifyTransformStream(null as never, ABC_DIGEST)).toThrow(TypeError);
    expect(() => new VerifyTransformStream({ name: "x" } as never, ABC_DIGEST)).toThrow(TypeError);
  });

  it("verifies an empty stream at flush", async () => {
    const emptyDigest = Uint8Array.from(
      Buffer.from("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "hex"),
    );
    await collect(sourceOf([]).pipeThrough(verify(sha256(), emptyDigest)));
    await expect(
      collect(sourceOf([]).pipeThrough(verify(sha256(), ABC_DIGEST))),
    ).rejects.toBeInstanceOf(DigestMismatchError);
  });

  it("is not affected by downstream mutation of passed-through chunks", async () => {
    const stream = verify(sha256(), ABC_DIGEST);
    await sourceOf([textEncoder.encode("abc")]).pipeThrough(stream)
      .pipeTo(new WritableStream<Uint8Array>({
        write(chunk) {
          chunk.fill(0);
        },
      }));
  });

  it("does not verify when the writable side is aborted", async () => {
    const stream = verify(sha256(), new Uint8Array(32));
    const writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();
    const reading = reader.read();
    await writer.write(textEncoder.encode("abc"));
    await reading;
    await writer.abort(new Error("stop"));
    // Aborting before flush raises no mismatch error; the readable side
    // errors with the abort reason instead.
    await expect(reader.read()).rejects.toThrow("stop");
  });

  it("defensively copies the expected value", async () => {
    const expected = ABC_DIGEST.slice();
    const stream = verify(sha256(), expected);
    expected.fill(0);
    await collect(sourceOf([textEncoder.encode("abc")]).pipeThrough(stream));
  });

  it("defensively copies a SharedArrayBuffer-backed expected value", async () => {
    const shared = new SharedArrayBuffer(32);
    const expected = new Uint8Array(shared);
    expected.set(ABC_DIGEST);
    const stream = verify(sha256(), expected);
    expected.fill(0);
    await collect(sourceOf([textEncoder.encode("abc")]).pipeThrough(stream));
  });

  it("does not verify when cancelled before flush", async () => {
    const wrong = new Uint8Array(32);
    const stream = verify(sha256(), wrong);
    const readable = sourceOf([textEncoder.encode("abc")]).pipeThrough(stream);
    const reader = readable.getReader();
    await reader.read();
    await reader.cancel(new Error("stop"));
    // No mismatch error surfaces from cancellation.
  });

  it("propagates chunk type errors", async () => {
    const stream = verify(sha256(), ABC_DIGEST);
    const source = new ReadableStream<unknown>({
      start(controller) {
        controller.enqueue("not bytes");
        controller.close();
      },
    });
    await expect(
      source.pipeThrough(stream as TransformStream<unknown, Uint8Array>)
        .pipeTo(new WritableStream<Uint8Array>()),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("accepts queuing strategies", async () => {
    const stream = verify(sha256(), ABC_DIGEST, {
      writableStrategy: new CountQueuingStrategy({ highWaterMark: 4 }),
      readableStrategy: new CountQueuingStrategy({ highWaterMark: 4 }),
    });
    await collect(sourceOf([textEncoder.encode("abc")]).pipeThrough(stream));
  });
});
