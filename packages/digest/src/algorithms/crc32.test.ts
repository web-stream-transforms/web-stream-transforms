import { describe, expect, it } from "vitest";
import { crc32, digest } from "./crc32.js";

const textEncoder = new TextEncoder();

function checksum(chunks: readonly Uint8Array[]): Uint8Array {
  const hasher = crc32().create();
  for (const chunk of chunks) {
    hasher.update(chunk);
  }
  return hasher.digest();
}

describe("crc32", () => {
  it("exposes algorithm metadata", () => {
    expect(crc32().name).toBe("crc32");
    expect(crc32().byteLength).toBe(4);
  });

  it("matches the standard check values as 4 big-endian bytes", () => {
    expect(checksum([textEncoder.encode("123456789")])).toEqual(new Uint8Array([0xcb, 0xf4, 0x39, 0x26]));
    expect(checksum([])).toEqual(new Uint8Array([0x00, 0x00, 0x00, 0x00]));
    expect(checksum([textEncoder.encode("The quick brown fox jumps over the lazy dog")]))
      .toEqual(new Uint8Array([0x41, 0x4f, 0xa3, 0x39]));
  });

  it("is invariant to chunk boundaries", () => {
    const data = textEncoder.encode("123456789");
    const oneShot = checksum([data]);
    const bytewise = checksum(Array.from(data, byte => new Uint8Array([byte])));
    expect(bytewise).toEqual(oneShot);
    expect(checksum([data.subarray(0, 4), data.subarray(4)])).toEqual(oneShot);
  });

  it("provides a digest() shorthand stream factory for this subpath", async () => {
    const stream = digest();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("1234"));
        controller.enqueue(textEncoder.encode("56789"));
        controller.close();
      },
    });
    await source.pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>({ write() {} }));
    await expect(stream.digest).resolves.toEqual(new Uint8Array([0xcb, 0xf4, 0x39, 0x26]));
  });
});
