import { describe, expect, it } from "vitest";
import { crc32c, digest } from "./crc32c.js";

const textEncoder = new TextEncoder();

function checksum(chunks: readonly Uint8Array[]): Uint8Array {
  const hasher = crc32c().create();
  for (const chunk of chunks) {
    hasher.update(chunk);
  }
  return hasher.digest();
}

describe("crc32c", () => {
  it("exposes algorithm metadata", () => {
    expect(crc32c().name).toBe("crc32c");
    expect(crc32c().byteLength).toBe(4);
  });

  it("matches the RFC 3720 check values as 4 big-endian bytes", () => {
    expect(checksum([textEncoder.encode("123456789")])).toEqual(new Uint8Array([0xe3, 0x06, 0x92, 0x83]));
    expect(checksum([])).toEqual(new Uint8Array([0x00, 0x00, 0x00, 0x00]));
    const ones = new Uint8Array(32).fill(0xff);
    expect(checksum([ones])).toEqual(new Uint8Array([0x62, 0xa8, 0xab, 0x43]));
    const zeros = new Uint8Array(32);
    expect(checksum([zeros])).toEqual(new Uint8Array([0x8a, 0x91, 0x36, 0xaa]));
  });

  it("is invariant to chunk boundaries", () => {
    const data = textEncoder.encode("123456789");
    const oneShot = checksum([data]);
    const bytewise = checksum(Array.from(data, byte => new Uint8Array([byte])));
    expect(bytewise).toEqual(oneShot);
    expect(checksum([data.subarray(0, 1), data.subarray(1, 8), data.subarray(8)])).toEqual(oneShot);
  });

  it("provides a digest() shorthand stream factory for this subpath", async () => {
    const stream = digest();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("123456789"));
        controller.close();
      },
    });
    await source.pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>({ write() {} }));
    await expect(stream.digest).resolves.toEqual(new Uint8Array([0xe3, 0x06, 0x92, 0x83]));
  });
});
