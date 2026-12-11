import { describe, expect, it } from "vitest";
import { digest as digest384, sha384 } from "./sha384.js";
import { digest as digest512, sha512 } from "./sha512.js";
import type { DigestAlgorithm } from "../types.js";

const textEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function hashChunks(algorithm: DigestAlgorithm, chunks: readonly Uint8Array[]): Uint8Array {
  const hasher = algorithm.create();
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

const ABC_112 = "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmno"
  + "ijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu";

describe("sha512", () => {
  it("exposes algorithm metadata and independent hashers", () => {
    const algorithm = sha512();
    expect(algorithm.name).toBe("sha512");
    expect(algorithm.byteLength).toBe(64);
    expect(algorithm.blockLength).toBe(128);
    const first = algorithm.create();
    const second = algorithm.create();
    first.update(textEncoder.encode("abc"));
    expect(toHex(second.digest())).toBe(
      "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce"
      + "47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e",
    );
    expect(toHex(first.digest())).toBe(
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a"
      + "2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
  });

  it("matches the FIPS 180-4 known-answer vectors", { timeout: 30_000 }, () => {
    expect(toHex(hashChunks(sha512(), []))).toBe(
      "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce"
      + "47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e",
    );
    expect(toHex(hashChunks(sha512(), [textEncoder.encode("abc")]))).toBe(
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a"
      + "2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
    expect(toHex(hashChunks(sha512(), [textEncoder.encode(ABC_112)]))).toBe(
      "8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb68890185"
      + "01d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909",
    );
    const million = new Uint8Array(1_000_000).fill(0x61);
    expect(toHex(hashChunks(sha512(), splitEvery(million, 1000)))).toBe(
      "e718483d0ce769644e2e42c7bc15b4638e1f98b13b2044285632a803afa973eb"
      + "de0ff244877ea60a4cb0432ce577c31beb009c5c2c49aa2e4eadb217ad8cc09b",
    );
  });

  it("handles carry-heavy input and padding boundaries", async () => {
    const ff = new Uint8Array(5552).fill(0xff);
    expect(toHex(hashChunks(sha512(), splitEvery(ff, 129)))).toBe(
      "24e3ddbfbe0990d301f56da3023a3e617acb9f4828bfd66474649455f6505bba"
      + "90004af626fba88dbfceb7237a14f426cd2f7f92bf91184ea2ec11df7a828f10",
    );
    for (const length of [111, 112, 113, 127, 128, 129, 239, 240, 255, 256]) {
      const data = new Uint8Array(length);
      for (let i = 0; i < length; i += 1) {
        data[i] = (i * 31 + 7) & 0xff;
      }
      const expected = new Uint8Array(await crypto.subtle.digest("SHA-512", data));
      expect(hashChunks(sha512(), splitEvery(data, 1))).toEqual(expected);
      expect(hashChunks(sha512(), [data])).toEqual(expected);
    }
  });

  it("is invariant to chunk boundaries", () => {
    const data = new Uint8Array(400);
    for (let i = 0; i < data.byteLength; i += 1) {
      data[i] = (i * 17 + 3) & 0xff;
    }
    const oneShot = hashChunks(sha512(), [data]);
    expect(hashChunks(sha512(), splitEvery(data, 1))).toEqual(oneShot);
    expect(hashChunks(sha512(), splitEvery(data, 127))).toEqual(oneShot);
    expect(hashChunks(sha512(), splitEvery(data, 128))).toEqual(oneShot);
    expect(hashChunks(sha512(), [new Uint8Array(0), data, new Uint8Array(0)])).toEqual(oneShot);
  });

  it("provides a digest() shorthand stream factory for this subpath", async () => {
    const stream = digest512();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("abc"));
        controller.close();
      },
    });
    await source.pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>());
    expect(toHex(await stream.digest)).toBe(
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a"
      + "2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
  });
});

describe("sha384", () => {
  it("exposes algorithm metadata", () => {
    const algorithm = sha384();
    expect(algorithm.name).toBe("sha384");
    expect(algorithm.byteLength).toBe(48);
    expect(algorithm.blockLength).toBe(128);
  });

  it("matches the FIPS 180-4 known-answer vectors", { timeout: 30_000 }, () => {
    expect(toHex(hashChunks(sha384(), []))).toBe(
      "38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da"
      + "274edebfe76f65fbd51ad2f14898b95b",
    );
    expect(toHex(hashChunks(sha384(), [textEncoder.encode("abc")]))).toBe(
      "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed"
      + "8086072ba1e7cc2358baeca134c825a7",
    );
    expect(toHex(hashChunks(sha384(), [textEncoder.encode(ABC_112)]))).toBe(
      "09330c33f71147e83d192fc782cd1b4753111b173b3b05d22fa08086e3b0f712f"
      + "cc7c71a557e2db966c3e9fa91746039",
    );
    const million = new Uint8Array(1_000_000).fill(0x61);
    expect(toHex(hashChunks(sha384(), splitEvery(million, 999)))).toBe(
      "9d0e1809716474cb086e834e310a4a1ced149e9c00f248527972cec5704c2a5b"
      + "07b8b3dc38ecc4ebae97ddd87f3d8985",
    );
  });

  it("handles carry-heavy input and chunk boundaries", async () => {
    const ff = new Uint8Array(5552).fill(0xff);
    expect(toHex(hashChunks(sha384(), splitEvery(ff, 1)))).toBe(
      "9791cf79da2873ed25cfa431507e1082cd1f9291815b1cd71d7481da81c88ad7"
      + "2d0f384da7f400f6bb401da5be40ad01",
    );
    for (const length of [111, 112, 127, 128, 129]) {
      const data = new Uint8Array(length).fill(0xa5);
      const expected = new Uint8Array(await crypto.subtle.digest("SHA-384", data));
      expect(hashChunks(sha384(), splitEvery(data, 13))).toEqual(expected);
    }
  });

  it("provides a digest() shorthand stream factory for this subpath", async () => {
    const stream = digest384();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(textEncoder.encode("abc"));
        controller.close();
      },
    });
    await source.pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>());
    expect(toHex(await stream.digest)).toBe(
      "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed"
      + "8086072ba1e7cc2358baeca134c825a7",
    );
  });
});
