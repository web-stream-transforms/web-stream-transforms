import { describe, expect, it } from "vitest";
import { sha256 } from "./algorithms/sha256.js";
import { sha384 } from "./algorithms/sha384.js";
import { sha512 } from "./algorithms/sha512.js";
import { DigestTransformStream } from "./DigestTransformStream.js";
import { hmac } from "./hmac.js";
import type { DigestAlgorithm, HmacCapableAlgorithm } from "./types.js";

const textEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function mac(algorithm: DigestAlgorithm, chunks: readonly Uint8Array[]): string {
  const hasher = algorithm.create();
  for (const chunk of chunks) {
    hasher.update(chunk);
  }
  return toHex(hasher.digest());
}

// RFC 4231 test cases 1-7.
const CASES: readonly { key: Uint8Array, data: Uint8Array }[] = [
  { key: new Uint8Array(20).fill(0x0b), data: textEncoder.encode("Hi There") },
  { key: textEncoder.encode("Jefe"), data: textEncoder.encode("what do ya want for nothing?") },
  { key: new Uint8Array(20).fill(0xaa), data: new Uint8Array(50).fill(0xdd) },
  {
    key: Uint8Array.from({ length: 25 }, (_, i) => i + 1),
    data: new Uint8Array(50).fill(0xcd),
  },
  { key: new Uint8Array(20).fill(0x0c), data: textEncoder.encode("Test With Truncation") },
  {
    key: new Uint8Array(131).fill(0xaa),
    data: textEncoder.encode("Test Using Larger Than Block-Size Key - Hash Key First"),
  },
  {
    key: new Uint8Array(131).fill(0xaa),
    data: textEncoder.encode(
      "This is a test using a larger than block-size key and a larger than "
      + "block-size data. The key needs to be hashed before being used by "
      + "the HMAC algorithm.",
    ),
  },
];

const EXPECTED: Record<string, readonly string[]> = {
  sha256: [
    "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
    "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe",
    "82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b",
    "a3b6167473100ee06e0c796c2955552bfa6f7c0a6a8aef8b93f860aab0cd20c5",
    "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54",
    "9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2",
  ],
  sha384: [
    "afd03944d84895626b0825f4ab46907f15f9dadbe4101ec682aa034c7cebc59c"
    + "faea9ea9076ede7f4af152e8b2fa9cb6",
    "af45d2e376484031617f78d2b58a6b1b9c7ef464f5a01b47e42ec3736322445e"
    + "8e2240ca5e69e2c78b3239ecfab21649",
    "88062608d3e6ad8a0aa2ace014c8a86f0aa635d947ac9febe83ef4e55966144b"
    + "2a5ab39dc13814b94e3ab6e101a34f27",
    "3e8a69b7783c25851933ab6290af6ca77a9981480850009cc5577c6e1f573b4e"
    + "6801dd23c4a7d679ccf8a386c674cffb",
    "3abf34c3503b2a23a46efc619baef897f4c8e42c934ce55ccbae9740fcbc1af4"
    + "ca62269e2a37cd88ba926341efe4aeea",
    "4ece084485813e9088d2c63a041bc5b44f9ef1012a2b588f3cd11f05033ac4c6"
    + "0c2ef6ab4030fe8296248df163f44952",
    "6617178e941f020d351e2f254e8fd32c602420feb0b8fb9adccebb82461e99c5"
    + "a678cc31e799176d3860e6110c46523e",
  ],
  sha512: [
    "87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cde"
    + "daa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854",
    "164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea250554"
    + "9758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737",
    "fa73b0089d56a284efb0f0756c890be9b1b5dbdd8ee81a3655f83e33b2279d39"
    + "bf3e848279a722c806b485a47e67c807b946a337bee8942674278859e13292fb",
    "b0ba465637458c6990e5a8c5f61d4af7e576d97ff94b872de76f8050361ee3db"
    + "a91ca5c11aa25eb4d679275cc5788063a5f19741120c4f2de2adebeb10a298dd",
    "415fad6271580a531d4179bc891d87a650188707922a4fbb36663a1eb16da008"
    + "711c5b50ddd0fc235084eb9d3364a1454fb2ef67cd1d29fe6773068ea266e96b",
    "80b24263c7c1a3ebb71493c1dd7be8b49b46d1f41b4aeec1121b013783f8f352"
    + "6b56d037e05f2598bd0fd2215d6a1e5295e64f73f63f0aec8b915a985d786598",
    "e37b6a775dc87dbaa4dfa9f96e5e3ffddebd71f8867289865df5a32d20cdc944"
    + "b6022cac3c4982b10d5eeb55c3e4de15134676fb6de0446065c97440fa8c6a58",
  ],
};

describe("hmac", () => {
  it("matches RFC 4231 vectors for SHA-256, SHA-384, and SHA-512", () => {
    const factories = { sha256, sha384, sha512 } as const;
    for (const [name, factory] of Object.entries(factories)) {
      CASES.forEach(({ key, data }, index) => {
        expect(mac(hmac(factory(), key), [data])).toBe(EXPECTED[name]![index]);
      });
    }
  });

  it("exposes name and byteLength of the underlying hash", () => {
    const algorithm = hmac(sha256(), new Uint8Array([1, 2, 3]));
    expect(algorithm.name).toBe("hmac-sha256");
    expect(algorithm.byteLength).toBe(32);
    expect("blockLength" in algorithm).toBe(false);
  });

  it("accepts an empty key", () => {
    expect(mac(hmac(sha256(), new Uint8Array(0)), []))
      .toBe("b613679a0814d9ec772f95d778c35fc5ff1697c493715653c6c712144292c5ad");
  });

  it("handles keys at and above the block length", async () => {
    for (const keyLength of [63, 64, 65, 128, 129]) {
      const key = new Uint8Array(keyLength).fill(0x0b);
      const data = textEncoder.encode("boundary");
      const cryptoKey = await crypto.subtle.importKey(
        "raw",
        key,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const expected = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data));
      expect(mac(hmac(sha256(), key), [data])).toBe(toHex(expected));
    }
  });

  it("defensively copies the key", () => {
    const key = new Uint8Array(20).fill(0x0b);
    const algorithm = hmac(sha256(), key);
    key.fill(0);
    expect(mac(algorithm, [textEncoder.encode("Hi There")])).toBe(EXPECTED.sha256![0]);
  });

  it("defensively copies a SharedArrayBuffer-backed key", () => {
    const shared = new SharedArrayBuffer(20);
    const key = new Uint8Array(shared).fill(0x0b);
    const algorithm = hmac(sha256(), key);
    key.fill(0);
    expect(mac(algorithm, [textEncoder.encode("Hi There")])).toBe(EXPECTED.sha256![0]);
  });

  it("is invariant to chunk boundaries", () => {
    const algorithm = hmac(sha512(), new Uint8Array(131).fill(0xaa));
    const data = CASES[6]!.data;
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < data.byteLength; i += 1) {
      chunks.push(data.subarray(i, i + 1));
    }
    expect(mac(algorithm, chunks)).toBe(EXPECTED.sha512![6]);
  });

  it("supports multiple independent hashers from one algorithm instance", () => {
    const algorithm = hmac(sha256(), new Uint8Array(20).fill(0x0b));
    expect(mac(algorithm, [textEncoder.encode("Hi There")])).toBe(EXPECTED.sha256![0]);
    expect(mac(algorithm, [textEncoder.encode("Hi There")])).toBe(EXPECTED.sha256![0]);
  });

  it("works through DigestTransformStream across chunk boundaries", async () => {
    const stream = new DigestTransformStream(hmac(sha256(), textEncoder.encode("Jefe")));
    const data = textEncoder.encode("what do ya want for nothing?");
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < data.byteLength; i += 1) {
          controller.enqueue(data.subarray(i, i + 1));
        }
        controller.close();
      },
    });
    await source.pipeThrough(stream).pipeTo(new WritableStream<Uint8Array>());
    expect(toHex(await stream.digest)).toBe(EXPECTED.sha256![1]);
  });

  it("rejects invalid algorithms at runtime", () => {
    const key = new Uint8Array([1]);
    const base = sha256();
    expect(() => hmac(null as never, key)).toThrow(TypeError);
    expect(() => hmac("sha256" as never, key)).toThrow(TypeError);
    expect(() => hmac({ ...base, name: 42 } as never, key)).toThrow(TypeError);
    expect(() => hmac({ ...base, create: null } as never, key)).toThrow(TypeError);
    expect(() => hmac({ ...base, blockLength: "64" } as never, key)).toThrow(TypeError);
    expect(() => hmac({ ...base, byteLength: "32" } as never, key)).toThrow(TypeError);
    expect(() => hmac({ ...base, blockLength: 0 }, key)).toThrow(RangeError);
    expect(() => hmac({ ...base, blockLength: -64 }, key)).toThrow(RangeError);
    expect(() => hmac({ ...base, blockLength: 64.5 }, key)).toThrow(RangeError);
    expect(() => hmac({ ...base, byteLength: 0 }, key)).toThrow(RangeError);
    expect(() => hmac({ ...base, byteLength: Number.NaN }, key)).toThrow(RangeError);
    expect(() => hmac({ ...base, byteLength: 65 }, key)).toThrow(RangeError);
    // Nesting hmac() is a type error; bypassing the type check is caught
    // by the missing blockLength at runtime.
    const nested = hmac(sha256(), key) as HmacCapableAlgorithm;
    expect(() => hmac(nested, key)).toThrow(TypeError);
  });

  it("rejects a non-buffer key", () => {
    expect(() => hmac(sha256(), "key" as never)).toThrow(TypeError);
  });

  it("propagates create() failures while hashing an over-long key", () => {
    const failure = new Error("create failed");
    const broken: HmacCapableAlgorithm = {
      name: "broken",
      byteLength: 32,
      blockLength: 64,
      create() {
        throw failure;
      },
    };
    expect(() => hmac(broken, new Uint8Array(65))).toThrow(failure);
  });
});
