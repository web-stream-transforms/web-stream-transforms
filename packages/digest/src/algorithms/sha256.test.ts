import { describe, expect, it } from "vitest";
import { digest, sha256 } from "./sha256.js";

const textEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function hashChunks(chunks: readonly Uint8Array[]): Uint8Array {
  const hasher = sha256().create();
  for (const chunk of chunks) {
    hasher.update(chunk);
  }
  return hasher.digest();
}

function splitEvery(data: Uint8Array, size: number): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < data.byteLength; i += size) {
    chunks.push(data.subarray(i, i + size));
  }
  return chunks;
}

describe("sha256", () => {
  it("exposes algorithm metadata and independent hashers", () => {
    const algorithm = sha256();
    expect(algorithm.name).toBe("sha256");
    expect(algorithm.byteLength).toBe(32);
    const first = algorithm.create();
    const second = algorithm.create();
    first.update(textEncoder.encode("abc"));
    expect(toHex(second.digest())).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(toHex(first.digest())).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("matches the NIST known-answer vectors", () => {
    expect(toHex(hashChunks([]))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(toHex(hashChunks([textEncoder.encode("abc")])))
      .toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(toHex(hashChunks([textEncoder.encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")])))
      .toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(toHex(hashChunks([
      textEncoder.encode("abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu"),
    ]))).toBe("cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1");

    const million = new Uint8Array(1_000_000).fill(0x61);
    expect(toHex(hashChunks(splitEvery(million, 1000))))
      .toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });

  it("is invariant to chunk boundaries, including 1-byte feeds and block crossings", () => {
    const data = new Uint8Array(200);
    for (let i = 0; i < data.byteLength; i += 1) {
      data[i] = (i * 31 + 7) & 0xff;
    }
    const oneShot = hashChunks([data]);
    expect(hashChunks(splitEvery(data, 1))).toEqual(oneShot);
    expect(hashChunks(splitEvery(data, 63))).toEqual(oneShot);
    expect(hashChunks(splitEvery(data, 64))).toEqual(oneShot);
    expect(hashChunks(splitEvery(data, 65))).toEqual(oneShot);
    expect(hashChunks([data.subarray(0, 13), data.subarray(13, 64), data.subarray(64, 129), data.subarray(129)]))
      .toEqual(oneShot);
    expect(hashChunks([new Uint8Array(0), data, new Uint8Array(0)])).toEqual(oneShot);
  });

  it("agrees with crypto.subtle.digest on pseudo-random data", async () => {
    let seed = 0x12345678;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const data = new Uint8Array(4097);
    for (let i = 0; i < data.byteLength; i += 1) {
      data[i] = next() & 0xff;
    }
    const expected = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    expect(hashChunks(splitEvery(data, 97))).toEqual(expected);
  });

  it("provides a digest() shorthand stream factory for this subpath", async () => {
    const stream = digest();
    const chunks: Uint8Array[] = [];
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("ab"));
        controller.enqueue(textEncoder.encode("c"));
        controller.close();
      },
    });
    await source.pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>({
      write(chunk) {
        chunks.push(chunk);
      },
    }));
    expect(new TextDecoder().decode(chunks[0])).toBe("ab");
    expect(toHex(await stream.digest)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
