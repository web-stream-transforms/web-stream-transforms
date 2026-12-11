import { describe, expect, it } from "vitest";
import { adler32, digest } from "./adler32.js";

const textEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function checksum(chunks: readonly Uint8Array[]): string {
  const hasher = adler32().create();
  for (const chunk of chunks) {
    hasher.update(chunk);
  }
  return toHex(hasher.digest());
}

describe("adler32", () => {
  it("exposes algorithm metadata without blockLength", () => {
    const algorithm = adler32();
    expect(algorithm.name).toBe("adler32");
    expect(algorithm.byteLength).toBe(4);
    expect("blockLength" in algorithm).toBe(false);
  });

  it("matches known-answer vectors", () => {
    expect(checksum([])).toBe("00000001");
    expect(checksum([new Uint8Array(0)])).toBe("00000001");
    expect(checksum([textEncoder.encode("Wikipedia")])).toBe("11e60398");
    expect(checksum([textEncoder.encode("123456789")])).toBe("091e01de");
  });

  it("handles the NMAX deferred-modulo boundary with 0xff input", () => {
    // Reference values computed with zlib's adler32. Small-valued input
    // would not push `b` past 2^31, so the boundary is only exercised by
    // 0xff-filled input of at least 5552 bytes.
    expect(checksum([new Uint8Array(5552).fill(0xff)])).toBe("f18f9b8c");
    expect(checksum([new Uint8Array(5553).fill(0xff)])).toBe("8e299c8b");
    // Spans multiple NMAX segments (5552 * 2 + 1).
    expect(checksum([new Uint8Array(11105).fill(0xff)])).toBe("37a33825");
  });

  it("is invariant to chunk boundaries crossing NMAX", () => {
    const ff = new Uint8Array(11105).fill(0xff);
    expect(checksum([ff.subarray(0, 5551), ff.subarray(5551, 5553), ff.subarray(5553)]))
      .toBe("37a33825");
    const oneByteChunks: Uint8Array[] = [];
    for (let i = 0; i < 6000; i += 1) {
      oneByteChunks.push(ff.subarray(i, i + 1));
    }
    expect(checksum(oneByteChunks)).toBe(checksum([ff.subarray(0, 6000)]));
  });

  it("provides a digest() shorthand stream factory for this subpath", async () => {
    const stream = digest();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("Wiki"));
        controller.enqueue(textEncoder.encode("pedia"));
        controller.close();
      },
    });
    await source.pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>());
    expect(toHex(await stream.digest)).toBe("11e60398");
  });
});
