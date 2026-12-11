import { describe, expect, it, vi } from "vitest";
import { sha256 } from "./algorithms/sha256.js";
import { DigestTransformStream } from "./DigestTransformStream.js";
import { digestStream } from "./digestStream.js";

const textEncoder = new TextEncoder();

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

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

describe("digestStream", () => {
  it("consumes the source and resolves with the digest", async () => {
    const result = await digestStream(
      sourceOf([textEncoder.encode("a"), new Uint8Array(0), textEncoder.encode("bc")]),
      sha256(),
    );
    expect(toHex(result))
      .toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("resolves with the empty-input digest for an empty source", async () => {
    expect(toHex(await digestStream(sourceOf([]), sha256())))
      .toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("agrees with DigestTransformStream", async () => {
    const data = [textEncoder.encode("hello "), textEncoder.encode("world")];
    const stream = new DigestTransformStream(sha256());
    await sourceOf(data).pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>());
    expect(await digestStream(sourceOf(data), sha256())).toEqual(await stream.digest);
  });

  it("rejects with the source error", async () => {
    const failure = new Error("source failed");
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("a"));
        controller.error(failure);
      },
    });
    await expect(digestStream(source, sha256())).rejects.toBe(failure);
  });

  it("rejects with TypeError for a non-buffer chunk", async () => {
    const source = new ReadableStream<unknown>({
      start(controller) {
        controller.enqueue("not bytes");
        controller.close();
      },
    });
    await expect(
      digestStream(source as ReadableStream<Uint8Array>, sha256()),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("aborts via signal and cancels the source", async () => {
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(textEncoder.encode("x"));
      },
      cancel,
    });
    const controller = new AbortController();
    const result = digestStream(source, sha256(), { signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(result).rejects.toThrow("stop");
    expect(cancel).toHaveBeenCalled();
  });

  it("rejects with the reason of an already-aborted signal", async () => {
    const controller = new AbortController();
    const reason = new Error("already aborted");
    controller.abort(reason);
    await expect(
      digestStream(sourceOf([textEncoder.encode("abc")]), sha256(), { signal: controller.signal }),
    ).rejects.toBe(reason);
  });

  it("rejects invalid arguments without locking the source", async () => {
    const source = sourceOf([textEncoder.encode("abc")]);
    await expect(digestStream(null as never, sha256())).rejects.toBeInstanceOf(TypeError);
    await expect(digestStream(source, null as never)).rejects.toBeInstanceOf(TypeError);
    await expect(digestStream(source, { name: "x", byteLength: 1 } as never))
      .rejects.toBeInstanceOf(TypeError);
    await expect(digestStream(source, sha256(), null as never)).rejects.toBeInstanceOf(TypeError);
    expect(source.locked).toBe(false);
    // The source is still usable by the caller.
    expect(toHex(await digestStream(source, sha256())))
      .toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("rejects when algorithm.create() throws, leaving the source unlocked", async () => {
    const failure = new Error("create failed");
    const source = sourceOf([textEncoder.encode("abc")]);
    await expect(digestStream(source, {
      name: "broken",
      byteLength: 1,
      create() {
        throw failure;
      },
    })).rejects.toBe(failure);
    expect(source.locked).toBe(false);
  });

  it("rejects with the cancellation failure when source.cancel() rejects on abort", async () => {
    const cancelFailure = new Error("cancel failed");
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(textEncoder.encode("x"));
      },
      cancel() {
        throw cancelFailure;
      },
    });
    const controller = new AbortController();
    const result = digestStream(source, sha256(), { signal: controller.signal });
    controller.abort(new Error("stop"));
    // Standard pipeTo semantics: the cancellation failure replaces the
    // original abort reason (unlike the helpers terminal functions).
    await expect(result).rejects.toBe(cancelFailure);
  });

  it("rejects with the cancellation failure when source.cancel() rejects after a chunk TypeError", async () => {
    const cancelFailure = new Error("cancel failed");
    const source = new ReadableStream<unknown>({
      start(controller) {
        controller.enqueue("not bytes");
      },
      cancel() {
        throw cancelFailure;
      },
    });
    await expect(
      digestStream(source as ReadableStream<Uint8Array>, sha256()),
    ).rejects.toBe(cancelFailure);
  });

  it("validates arguments before consulting an already-aborted signal", async () => {
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({ cancel });
    const controller = new AbortController();
    controller.abort(new Error("already aborted"));
    await expect(
      digestStream(source, null as never, { signal: controller.signal }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(cancel).not.toHaveBeenCalled();
    expect(source.locked).toBe(false);
  });

  it("does not call hasher.digest() on abort or error paths", async () => {
    let digestCalls = 0;
    const counting = {
      name: "counting",
      byteLength: 1,
      create() {
        return {
          update() {},
          digest() {
            digestCalls += 1;
            return new Uint8Array([0]);
          },
        };
      },
    };
    const failure = new Error("source failed");
    const errorSource = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(failure);
      },
    });
    await expect(digestStream(errorSource, counting)).rejects.toBe(failure);

    const cancel = vi.fn();
    const abortSource = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(textEncoder.encode("x"));
      },
      cancel,
    });
    const controller = new AbortController();
    const reason = new Error("already aborted");
    controller.abort(reason);
    await expect(
      digestStream(abortSource, counting, { signal: controller.signal }),
    ).rejects.toBe(reason);
    expect(cancel).toHaveBeenCalled();
    expect(digestCalls).toBe(0);
  });

  it("rejects an invalid signal via the standard pipeTo check", async () => {
    await expect(
      digestStream(sourceOf([]), sha256(), { signal: {} as AbortSignal }),
    ).rejects.toBeInstanceOf(TypeError);
  });
});
