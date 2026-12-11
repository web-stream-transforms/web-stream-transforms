import { runInNewContext } from "node:vm";

import { describe, expect, it, vi } from "vitest";

import {
  DecryptError,
  DecryptTransformStream,
  EncryptTransformStream,
  createDecryptTransformer,
  createEncryptTransformer,
  decrypt,
  encrypt,
} from "./core.js";

const encoder = new TextEncoder();
const KEY16 = new Uint8Array(16).map((_, i) => i);
const KEY32 = new Uint8Array(32).map((_, i) => i);
const AD = encoder.encode("additional-data");

function from(chunks: AllowSharedBufferSource[]): ReadableStream<AllowSharedBufferSource> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array[]> {
  return Array.fromAsync(stream);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function pattern(length: number): Uint8Array {
  return new Uint8Array(length).map((_, i) => (i * 7 + 3) % 256);
}

function hexToBytes(hex: string): Uint8Array {
  return new Uint8Array(hex.match(/../g)!.map(b => parseInt(b, 16)));
}

async function encryptBytes(
  plaintext: Uint8Array,
  key: CryptoKey | AllowSharedBufferSource = KEY16,
  options?: ConstructorParameters<typeof EncryptTransformStream>[1],
  chunkSize?: number,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  if (chunkSize === undefined) {
    chunks.push(plaintext);
  }
  else {
    for (let i = 0; i < plaintext.byteLength; i += chunkSize) {
      chunks.push(plaintext.subarray(i, i + chunkSize));
    }
    if (plaintext.byteLength === 0) {
      chunks.push(new Uint8Array(0));
    }
  }
  return concatBytes(await collect(from(chunks).pipeThrough(encrypt(key, options))));
}

async function decryptBytes(
  ciphertext: Uint8Array,
  key: CryptoKey | AllowSharedBufferSource = KEY16,
  options?: ConstructorParameters<typeof DecryptTransformStream>[1],
  chunkSize?: number,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  if (chunkSize === undefined) {
    chunks.push(ciphertext);
  }
  else {
    for (let i = 0; i < ciphertext.byteLength; i += chunkSize) {
      chunks.push(ciphertext.subarray(i, i + chunkSize));
    }
  }
  return concatBytes(await collect(from(chunks).pipeThrough(decrypt(key, options))));
}

// Ciphertexts generated with Google Tink (Python) AesGcmHkdfStreaming,
// SHA-256 HKDF, associated data "additional-data", key bytes 0x00, 0x01, ...
const TINK_VECTORS = [
  {
    key: KEY16,
    segmentSize: 64,
    plaintext: pattern(100),
    ciphertext: hexToBytes(
      "1840e6a297903151ddcf59e0cf90be7422ee5c314fda9b6fe14c8d8c755cc3bd1d66a28065a8dae6db759814a22fefa31970c26806bb5bbd010e3fa977545606397163cced1f8daab6b52de8ce623b8dfcae906097b7a10af92adcf0dfeb12bd4bc63c1ae90a0d739a9313e0eda1668294cee15f05887e039f5dda9f8ed8a6c4e1abef8670293959082a283c445949a42f205f0ae3c4c581a3ffb3bd7d66bbf464c9304a0033411fc9d706b6",
    ),
  },
  {
    key: KEY32,
    segmentSize: 128,
    plaintext: pattern(200),
    ciphertext: hexToBytes(
      "28fdfb77f5f55767e2efe9e59f4dc40a41eeaa1f9032a2f133c6dfcf823dae74e410a0caee24b92c71e0039eea4e77e01ce864fb4b148ce565f5ee07f2155c66d5be395bb013bb59589bbb3c38a2cbd64dc40b4e9cafbfeff893044a6abe7d6c6b06f29c61cb237b78572112e37f7b7837dbf2bd7913942f8221757b28176e7c4655ec005a6d3cc1f7e10730ee3e387625ecfab80461abf5cd94740e2e51eb3b17712ce8cf0277761f7784d36cf196b90e4195981c4694d2a00a27d32defdee4df9f848102f00c01ed1be858e0d3d4661988ec89f7cee2246a7aa7d1eaf5c7a05b456d1dfad4c9c231e760ce9ed5dba917ddce8c8b5c1bae71d4fedaced244a319d8db92255a28fe484b2c1525cca04d1bf99c3040dd38e14f417b10c9c3f653",
    ),
  },
  {
    key: KEY16,
    segmentSize: 64,
    plaintext: new Uint8Array(0),
    ciphertext: hexToBytes(
      "18d4938cc94bd15e045cfe5b7fb5b85148a77db6090d3bd26cdc9c4029e80097d7099c1fca010e81",
    ),
  },
];

describe("Tink compatibility", () => {
  it.each(TINK_VECTORS)(
    "decrypts Tink ciphertext (segment size $segmentSize, plaintext $plaintext.byteLength bytes)",
    async ({ key, segmentSize, plaintext, ciphertext }) => {
      const options = { ciphertextSegmentSize: segmentSize, additionalData: AD };
      expect(await decryptBytes(ciphertext, key, options)).toEqual(plaintext);
      expect(await decryptBytes(ciphertext, key, options, 1)).toEqual(plaintext);
      expect(await decryptBytes(ciphertext, key, options, 7)).toEqual(plaintext);
    },
  );

  it.each(TINK_VECTORS)(
    "reproduces Tink ciphertext with the same salt and nonce prefix (segment size $segmentSize)",
    async ({ key, segmentSize, plaintext, ciphertext }) => {
      const derivedKeySize = key.byteLength;
      const saltAndPrefix = ciphertext.slice(1, 1 + derivedKeySize + 7);
      const transformer = createEncryptTransformer(
        key,
        { ciphertextSegmentSize: segmentSize, additionalData: AD },
        { randomBytes: () => saltAndPrefix.slice() },
      );
      const stream = new TransformStream(transformer);
      const out = concatBytes(await collect(from([plaintext]).pipeThrough(stream)));
      expect(out).toEqual(ciphertext);
    },
  );
});

describe("round trips", () => {
  it("round-trips boundary lengths with a small segment size", async () => {
    // Key 16: header 24, segment 64, first capacity 24, later capacity 48.
    const options = { ciphertextSegmentSize: 64, additionalData: AD };
    for (const length of [0, 1, 23, 24, 25, 71, 72, 73, 119, 120, 121, 200]) {
      const plaintext = pattern(length);
      const ciphertext = await encryptBytes(plaintext, KEY16, options);
      expect(await decryptBytes(ciphertext, KEY16, options)).toEqual(plaintext);
    }
  });

  it("round-trips with arbitrary chunk boundaries and empty chunks", async () => {
    const options = { ciphertextSegmentSize: 64 };
    const plaintext = pattern(200);
    for (const chunkSize of [1, 3, 24, 64, 1000]) {
      const ciphertext = await encryptBytes(plaintext, KEY16, options, chunkSize);
      expect(await decryptBytes(ciphertext, KEY16, options, chunkSize)).toEqual(plaintext);
    }
    const withEmpty = concatBytes(await collect(
      from([new Uint8Array(0), plaintext.subarray(0, 10), new Uint8Array(0), plaintext.subarray(10)])
        .pipeThrough(encrypt(KEY16, options)),
    ));
    expect(await decryptBytes(withEmpty, KEY16, options)).toEqual(plaintext);
  });

  it("emits header plus first segment as one chunk, then one chunk per segment", async () => {
    const options = { ciphertextSegmentSize: 64 };
    const chunks = await collect(
      from([pattern(24 + 48 + 1)]).pipeThrough(encrypt(KEY16, options)),
    );
    expect(chunks.map(c => c.byteLength)).toEqual([64, 64, 17]);
    expect(chunks[0]![0]).toBe(24);
  });

  it("encrypts empty input to header plus tag and decrypts to no chunks", async () => {
    const ciphertext = await encryptBytes(new Uint8Array(0), KEY32);
    expect(ciphertext.byteLength).toBe(40 + 16);
    expect(ciphertext[0]).toBe(40);
    const chunks = await collect(from([ciphertext]).pipeThrough(decrypt(KEY32)));
    expect(chunks).toEqual([]);
  });

  it("uses different salt and nonce prefix per stream", async () => {
    const a = await encryptBytes(pattern(10), KEY16);
    const b = await encryptBytes(pattern(10), KEY16);
    expect(a).not.toEqual(b);
  });

  it("accepts queuing strategies", async () => {
    const options = {
      writableStrategy: new CountQueuingStrategy({ highWaterMark: 4 }),
      readableStrategy: new CountQueuingStrategy({ highWaterMark: 4 }),
    };
    const ciphertext = await encryptBytes(pattern(50), KEY16, options);
    expect(await decryptBytes(ciphertext, KEY16, options)).toEqual(pattern(50));
  });

  it("treats omitted and empty additionalData as equivalent", async () => {
    const ciphertext = await encryptBytes(pattern(10), KEY16);
    expect(await decryptBytes(ciphertext, KEY16, { additionalData: new Uint8Array(0) }))
      .toEqual(pattern(10));
  });
});

describe("key handling", () => {
  async function hkdfKey(bytes: Uint8Array, usages: KeyUsage[] = ["deriveKey"]): Promise<CryptoKey> {
    return crypto.subtle.importKey("raw", bytes.slice(), { name: "HKDF" }, false, usages);
  }

  it("accepts a non-extractable HKDF CryptoKey", async () => {
    const key = await hkdfKey(KEY32);
    expect(key.extractable).toBe(false);
    const ciphertext = await encryptBytes(pattern(50), key);
    expect(await decryptBytes(ciphertext, key)).toEqual(pattern(50));
    expect(await decryptBytes(ciphertext, KEY32)).toEqual(pattern(50));
  });

  it("interoperates raw 16-byte key with HKDF key plus keyLength 128", async () => {
    const key = await hkdfKey(KEY16);
    const ciphertext = await encryptBytes(pattern(50), KEY16);
    expect(await decryptBytes(ciphertext, key, { keyLength: 128 })).toEqual(pattern(50));
    // Without keyLength the HKDF key defaults to 256 and cannot decrypt.
    await expect(decryptBytes(ciphertext, key)).rejects.toBeInstanceOf(DecryptError);
  });

  it("allows keyLength 128 with a 32-byte raw key", async () => {
    const ciphertext = await encryptBytes(pattern(50), KEY32, { keyLength: 128 });
    expect(ciphertext[0]).toBe(24);
    expect(await decryptBytes(ciphertext, KEY32, { keyLength: 128 })).toEqual(pattern(50));
  });

  it("snapshots the raw key and additionalData synchronously", async () => {
    const key = KEY16.slice();
    const ad = AD.slice();
    const stream = encrypt(key, { additionalData: ad });
    key.fill(0);
    ad.fill(0);
    const ciphertext = concatBytes(
      await collect(from([pattern(50)]).pipeThrough(stream)),
    );
    expect(await decryptBytes(ciphertext, KEY16, { additionalData: AD })).toEqual(pattern(50));

    const decryptKey = KEY16.slice();
    const decryptAd = AD.slice();
    const decryptStream = decrypt(decryptKey, { additionalData: decryptAd });
    decryptKey.fill(0);
    decryptAd.fill(0);
    const plaintext = concatBytes(
      await collect(from([ciphertext]).pipeThrough(decryptStream)),
    );
    expect(plaintext).toEqual(pattern(50));
  });

  it("rejects invalid keys synchronously", async () => {
    expect(() => encrypt(new Uint8Array(15))).toThrow(RangeError);
    expect(() => encrypt(new Uint8Array(17))).toThrow(RangeError);
    expect(() => encrypt(new Uint8Array(33))).toThrow(RangeError);
    expect(() => encrypt(KEY16, { keyLength: 256 })).toThrow(RangeError);
    expect(() => encrypt("key" as unknown as Uint8Array)).toThrow(TypeError);
    expect(() => encrypt(null as unknown as Uint8Array)).toThrow(TypeError);
    expect(() => encrypt({} as CryptoKey)).toThrow(TypeError);

    const aesKey = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 128 },
      false,
      ["encrypt", "decrypt"],
    );
    expect(() => encrypt(aesKey)).toThrow(TypeError);
    expect(() => encrypt(aesKey)).toThrow(/AES-GCM/);

    const deriveBitsOnly = await hkdfKey(KEY16, ["deriveBits"]);
    expect(() => encrypt(deriveBitsOnly)).toThrow(TypeError);

    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    expect(() => encrypt(keyPair.publicKey)).toThrow(TypeError);

    expect(() => encrypt({
      type: "secret",
      algorithm: { name: "HKDF" },
      usages: "deriveKey",
    } as unknown as CryptoKey)).toThrow(TypeError);
    expect(() => encrypt({
      type: "secret",
      usages: ["deriveKey"],
    } as unknown as CryptoKey)).toThrow(TypeError);
  });

  it("propagates asynchronous key derivation failure as the original error", async () => {
    const fakeKey = {
      type: "secret",
      algorithm: { name: "HKDF" },
      usages: ["deriveKey"],
    } as unknown as CryptoKey;
    await expect(encryptBytes(pattern(10), fakeKey)).rejects.not.toBeInstanceOf(DecryptError);
    const ciphertext = await encryptBytes(pattern(10), KEY16);
    await expect(decryptBytes(ciphertext, fakeKey, { keyLength: 128 })).rejects.not.toBeInstanceOf(DecryptError);
  });
});

describe("option validation", () => {
  it("rejects invalid options synchronously", () => {
    expect(() => encrypt(KEY16, null as unknown as object)).toThrow(TypeError);
    expect(() => encrypt(KEY16, [] as unknown as object)).toThrow(TypeError);
    expect(() => encrypt(KEY16, "x" as unknown as object)).toThrow(TypeError);
    expect(() => encrypt(KEY16, { keyLength: "128" as unknown as 128 })).toThrow(TypeError);
    expect(() => encrypt(KEY16, { keyLength: 192 as 128 })).toThrow(RangeError);
    expect(() => encrypt(KEY16, { keyLength: Number.NaN as 128 })).toThrow(RangeError);
    expect(() => encrypt(KEY16, {
      ciphertextSegmentSize: "64" as unknown as number,
    })).toThrow(TypeError);
    expect(() => encrypt(KEY16, { ciphertextSegmentSize: 40 })).toThrow(RangeError);
    expect(() => encrypt(KEY16, { ciphertextSegmentSize: 64.5 })).toThrow(RangeError);
    expect(() => encrypt(KEY16, { ciphertextSegmentSize: Number.NaN })).toThrow(RangeError);
    expect(() => encrypt(KEY32, { ciphertextSegmentSize: 56 })).toThrow(RangeError);
    expect(() => encrypt(KEY16, { ciphertextSegmentSize: 16 * 1024 * 1024 + 1 }))
      .toThrow(RangeError);
    expect(() => encrypt(KEY16, {
      additionalData: "ad" as unknown as Uint8Array,
    })).toThrow(TypeError);
  });

  it("accepts the minimum and maximum segment sizes", async () => {
    const min = await encryptBytes(pattern(3), KEY16, { ciphertextSegmentSize: 41 });
    expect(await decryptBytes(min, KEY16, { ciphertextSegmentSize: 41 })).toEqual(pattern(3));
    const max = new EncryptTransformStream(KEY16, { ciphertextSegmentSize: 16 * 1024 * 1024 });
    await max.readable.cancel();
  });
});

describe("decryption failures", () => {
  const options = { ciphertextSegmentSize: 64, additionalData: AD };

  async function validCiphertext(): Promise<Uint8Array> {
    return encryptBytes(pattern(24 + 48 + 10), KEY16, options);
  }

  it("rejects tampering in every part with DecryptError", async () => {
    const ciphertext = await validCiphertext();
    const positions = [0, 1, 16, 17, 23, 24, 40, 63, 64, 100, ciphertext.byteLength - 1];
    for (const position of positions) {
      const tampered = ciphertext.slice();
      tampered[position]! ^= 1;
      await expect(decryptBytes(tampered, KEY16, options))
        .rejects.toBeInstanceOf(DecryptError);
    }
  });

  it("rejects swapped, duplicated, truncated, and extended ciphertext", async () => {
    const ciphertext = await validCiphertext();
    const headerAndFirst = ciphertext.subarray(0, 64);
    const second = ciphertext.subarray(64, 128);
    const rest = ciphertext.subarray(128);
    const swapped = concatBytes([headerAndFirst, rest, second]);
    await expect(decryptBytes(swapped, KEY16, options)).rejects.toBeInstanceOf(DecryptError);
    const duplicated = concatBytes([headerAndFirst, second, second, rest]);
    await expect(decryptBytes(duplicated, KEY16, options)).rejects.toBeInstanceOf(DecryptError);
    for (const length of [0, 1, 23, 24, 39, 40, 63, 64, 127, 128, ciphertext.byteLength - 1]) {
      await expect(decryptBytes(ciphertext.subarray(0, length), KEY16, options))
        .rejects.toBeInstanceOf(DecryptError);
    }
    const extended = concatBytes([ciphertext, new Uint8Array([1])]);
    await expect(decryptBytes(extended, KEY16, options)).rejects.toBeInstanceOf(DecryptError);
    const extendedSegment = concatBytes([ciphertext, pattern(64)]);
    await expect(decryptBytes(extendedSegment, KEY16, options))
      .rejects.toBeInstanceOf(DecryptError);
  });

  it("rejects an empty final segment after the first", async () => {
    // First segment non-final and valid, then a tag-only 16-byte segment.
    const ciphertext = await encryptBytes(pattern(25), KEY16, options);
    const crafted = concatBytes([ciphertext.subarray(0, 64), new Uint8Array(16)]);
    await expect(decryptBytes(crafted, KEY16, options)).rejects.toBeInstanceOf(DecryptError);
    const tooShort = concatBytes([ciphertext.subarray(0, 64), new Uint8Array(10)]);
    await expect(decryptBytes(tooShort, KEY16, options)).rejects.toBeInstanceOf(DecryptError);
  });

  it("rejects wrong key, additionalData, and segment size", async () => {
    const ciphertext = await validCiphertext();
    await expect(decryptBytes(ciphertext, KEY32, { ...options, keyLength: 128 }))
      .rejects.toBeInstanceOf(DecryptError);
    await expect(decryptBytes(ciphertext, KEY16, {
      ...options,
      additionalData: encoder.encode("other"),
    })).rejects.toBeInstanceOf(DecryptError);
    await expect(decryptBytes(ciphertext, KEY16, {
      ...options,
      ciphertextSegmentSize: 128,
    })).rejects.toBeInstanceOf(DecryptError);
  });

  it("may accept a segment size mismatch for a single segment, as documented", async () => {
    const ciphertext = await encryptBytes(pattern(10), KEY16, { ciphertextSegmentSize: 64 });
    expect(await decryptBytes(ciphertext, KEY16, { ciphertextSegmentSize: 256 }))
      .toEqual(pattern(10));
  });

  it("emits only verified plaintext before a later failure", async () => {
    const ciphertext = await validCiphertext();
    const tampered = ciphertext.slice();
    tampered[tampered.byteLength - 1]! ^= 1;
    const reader = from([tampered]).pipeThrough(decrypt(KEY16, options)).getReader();
    const received: Uint8Array[] = [];
    await expect((async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        received.push(value);
      }
    })()).rejects.toBeInstanceOf(DecryptError);
    expect(concatBytes(received)).toEqual(pattern(24 + 48));
  });

  it("DecryptError has a fixed name and message and no cause", async () => {
    const error = await decryptBytes(new Uint8Array(0), KEY16).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DecryptError);
    expect((error as DecryptError).name).toBe("DecryptError");
    expect((error as DecryptError).cause).toBeUndefined();
  });
});

describe("input handling", () => {
  it("accepts ArrayBuffer, views, SharedArrayBuffer, and cross-realm inputs", async () => {
    const plaintext = pattern(50);
    const sab = new SharedArrayBuffer(plaintext.byteLength);
    new Uint8Array(sab).set(plaintext);
    const cross = runInNewContext(
      "new Uint8Array([1, 2, 3, 4])",
    ) as Uint8Array;
    const ciphertext = concatBytes(await collect(from([
      plaintext.buffer as ArrayBuffer,
      new DataView(pattern(4).buffer),
      sab,
      cross,
    ]).pipeThrough(encrypt(KEY16))));
    const expected = concatBytes([plaintext, pattern(4), plaintext, new Uint8Array([1, 2, 3, 4])]);
    expect(await decryptBytes(ciphertext, KEY16)).toEqual(expected);
  });

  it("copies input chunks so buffer reuse cannot change accumulated bytes", async () => {
    const chunk = pattern(10);
    const stream = encrypt(KEY16, { ciphertextSegmentSize: 64 });
    const writer = stream.writable.getWriter();
    const collected = collect(stream.readable);
    await writer.write(chunk);
    chunk.fill(0xff);
    await writer.close();
    const ciphertext = concatBytes(await collected);
    expect(await decryptBytes(ciphertext, KEY16, { ciphertextSegmentSize: 64 }))
      .toEqual(pattern(10));
  });

  it("errors with TypeError on a non-buffer chunk", async () => {
    await expect(collect(from(["nope" as unknown as Uint8Array]).pipeThrough(encrypt(KEY16))))
      .rejects.toBeInstanceOf(TypeError);
    await expect(collect(from([42 as unknown as Uint8Array]).pipeThrough(decrypt(KEY16))))
      .rejects.toBeInstanceOf(TypeError);
  });
});

describe("capability and asynchronous failures", () => {
  function withCrypto(value: unknown, run: () => void): void {
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value, configurable: true });
    try {
      run();
    }
    finally {
      Object.defineProperty(globalThis, "crypto", original!);
    }
  }

  it("requires Web Crypto synchronously", () => {
    withCrypto(undefined, () => {
      expect(() => encrypt(KEY16)).toThrow(TypeError);
    });
    withCrypto({}, () => {
      expect(() => encrypt(KEY16)).toThrow(TypeError);
    });
    withCrypto({ subtle: crypto.subtle }, () => {
      expect(() => encrypt(KEY16)).toThrow(TypeError);
    });
    withCrypto({ getRandomValues: crypto.getRandomValues.bind(crypto) }, () => {
      expect(() => encrypt(KEY16)).toThrow(TypeError);
    });
  });

  it("propagates random generation failure without output", async () => {
    const stub = {
      subtle: crypto.subtle,
      getRandomValues: () => {
        throw new Error("no randomness");
      },
    };
    let stream!: EncryptTransformStream;
    withCrypto(stub, () => {
      stream = encrypt(KEY16);
    });
    await expect(collect(from([pattern(10)]).pipeThrough(stream)))
      .rejects.toThrow("no randomness");
  });

  it("propagates key import failure", async () => {
    const stub = {
      subtle: {
        importKey: () => Promise.reject(new Error("import failed")),
        deriveKey: crypto.subtle.deriveKey.bind(crypto.subtle),
        encrypt: crypto.subtle.encrypt.bind(crypto.subtle),
        decrypt: crypto.subtle.decrypt.bind(crypto.subtle),
      },
      getRandomValues: crypto.getRandomValues.bind(crypto),
    };
    let encryptStream!: EncryptTransformStream;
    let decryptStream!: DecryptTransformStream;
    withCrypto(stub, () => {
      encryptStream = encrypt(KEY16);
      decryptStream = decrypt(KEY16);
    });
    await expect(collect(from([pattern(10)]).pipeThrough(encryptStream)))
      .rejects.toThrow("import failed");
    await expect(collect(from([pattern(50)]).pipeThrough(decryptStream)))
      .rejects.toThrow("import failed");
  });

  it("propagates segment encryption failure", async () => {
    const stub = {
      subtle: {
        importKey: crypto.subtle.importKey.bind(crypto.subtle),
        deriveKey: crypto.subtle.deriveKey.bind(crypto.subtle),
        encrypt: () => Promise.reject(new Error("encrypt failed")),
        decrypt: crypto.subtle.decrypt.bind(crypto.subtle),
      },
      getRandomValues: crypto.getRandomValues.bind(crypto),
    };
    let stream!: EncryptTransformStream;
    withCrypto(stub, () => {
      stream = encrypt(KEY16);
    });
    await expect(collect(from([pattern(10)]).pipeThrough(stream)))
      .rejects.toThrow("encrypt failed");
  });
});

describe("cancellation and segment counter limits", () => {
  const controllerStub = {
    enqueue: () => undefined,
  } as unknown as TransformStreamDefaultController<Uint8Array>;

  it("transform and flush after cancel are no-ops", async () => {
    const encryptTransformer = createEncryptTransformer(KEY16, undefined);
    await encryptTransformer.start!(controllerStub);
    encryptTransformer.cancel(undefined);
    await encryptTransformer.transform!(pattern(10), controllerStub);
    await encryptTransformer.flush!(controllerStub);

    const decryptTransformer = createDecryptTransformer(KEY16, undefined);
    await decryptTransformer.start!(controllerStub);
    decryptTransformer.cancel(undefined);
    await decryptTransformer.transform!(pattern(50), controllerStub);
    await decryptTransformer.flush!(controllerStub);
  });

  it("cancelling the readable side stops output", async () => {
    const stream = encrypt(KEY16, { ciphertextSegmentSize: 64 });
    const writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();
    const reading = reader.read().catch(() => undefined);
    await writer.write(pattern(100));
    await reader.cancel();
    await reading;
    await writer.abort().catch(() => undefined);
  });

  it("does not enqueue after cancellation during segment encryption", async () => {
    let releaseEncrypt!: (value: ArrayBuffer) => void;
    const stub = {
      subtle: {
        importKey: crypto.subtle.importKey.bind(crypto.subtle),
        deriveKey: crypto.subtle.deriveKey.bind(crypto.subtle),
        encrypt: () => new Promise<ArrayBuffer>((resolve) => {
          releaseEncrypt = resolve;
        }),
        decrypt: crypto.subtle.decrypt.bind(crypto.subtle),
      },
      getRandomValues: crypto.getRandomValues.bind(crypto),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: stub, configurable: true });
    let stream: EncryptTransformStream;
    try {
      stream = encrypt(KEY16, { ciphertextSegmentSize: 64 });
    }
    finally {
      Object.defineProperty(globalThis, "crypto", original!);
    }
    const writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();
    const reading = reader.read().catch(() => undefined);
    const write = writer.write(pattern(25));
    // Wait until the held first segment reaches subtle.encrypt.
    await vi.waitFor(() => expect(releaseEncrypt).toBeTypeOf("function"));
    await reader.cancel();
    releaseEncrypt(new ArrayBuffer(40));
    await write.catch(() => undefined);
    await reading;
    await writer.abort().catch(() => undefined);
  });

  it("does not enqueue after cancellation during segment decryption", async () => {
    const ciphertext = await encryptBytes(pattern(10), KEY16, { ciphertextSegmentSize: 64 });
    let releaseDecrypt!: (value: ArrayBuffer) => void;
    const stub = {
      subtle: {
        importKey: crypto.subtle.importKey.bind(crypto.subtle),
        deriveKey: crypto.subtle.deriveKey.bind(crypto.subtle),
        encrypt: crypto.subtle.encrypt.bind(crypto.subtle),
        decrypt: () => new Promise<ArrayBuffer>((resolve) => {
          releaseDecrypt = resolve;
        }),
      },
      getRandomValues: crypto.getRandomValues.bind(crypto),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: stub, configurable: true });
    let transformer: ReturnType<typeof createDecryptTransformer>;
    try {
      transformer = createDecryptTransformer(KEY16, { ciphertextSegmentSize: 64 });
    }
    finally {
      Object.defineProperty(globalThis, "crypto", original!);
    }
    const enqueued: Uint8Array[] = [];
    const controller = {
      enqueue: (chunk: Uint8Array) => enqueued.push(chunk),
    } as unknown as TransformStreamDefaultController<Uint8Array>;
    await transformer.start!(controller);
    await transformer.transform!(ciphertext, controller);
    const flushing = transformer.flush!(controller);
    await vi.waitFor(() => expect(releaseDecrypt).toBeTypeOf("function"));
    transformer.cancel(undefined);
    releaseDecrypt(pattern(10).buffer as ArrayBuffer);
    await flushing;
    expect(enqueued).toEqual([]);
  });

  it("errors when the segment counter would overflow", async () => {
    const encryptTransformer = createEncryptTransformer(
      KEY16,
      { ciphertextSegmentSize: 64 },
      { initialSegmentIndex: 2 ** 32 },
    );
    const encryptStream = new TransformStream(encryptTransformer);
    await expect(collect(from([pattern(1)]).pipeThrough(encryptStream)))
      .rejects.toBeInstanceOf(RangeError);

    const ciphertext = await encryptBytes(pattern(10), KEY16, { ciphertextSegmentSize: 64 });
    const decryptTransformer = createDecryptTransformer(
      KEY16,
      { ciphertextSegmentSize: 64 },
      { initialSegmentIndex: 2 ** 32 },
    );
    const decryptStream = new TransformStream(decryptTransformer);
    await expect(collect(from([ciphertext]).pipeThrough(decryptStream)))
      .rejects.toBeInstanceOf(DecryptError);
  });

  it("encrypts the last segment index and then errors on more data", async () => {
    const transformer = createEncryptTransformer(
      KEY16,
      { ciphertextSegmentSize: 64 },
      { initialSegmentIndex: 2 ** 32 - 1 },
    );
    const stream = new TransformStream(transformer);
    // Later-segment capacity is 48; 49 bytes forces a second segment.
    await expect(collect(from([pattern(49)]).pipeThrough(stream)))
      .rejects.toBeInstanceOf(RangeError);
  });
});

describe("review regressions", () => {
  async function collectUntilError(
    stream: ReadableStream<Uint8Array>,
  ): Promise<{ chunks: Uint8Array[], error: unknown }> {
    const chunks: Uint8Array[] = [];
    try {
      for await (const chunk of stream) {
        chunks.push(chunk);
      }
      return { chunks, error: undefined };
    }
    catch (error) {
      return { chunks, error };
    }
  }

  it("round-trips at the last segment index and across 2^31", async () => {
    for (const initialSegmentIndex of [2 ** 32 - 1, 2 ** 31 - 1]) {
      const plaintext = pattern(initialSegmentIndex === 2 ** 31 - 1 ? 100 : 10);
      const encryptStream = new TransformStream(createEncryptTransformer(
        KEY16,
        { ciphertextSegmentSize: 64 },
        { initialSegmentIndex },
      ));
      const ciphertext = concatBytes(
        await collect(from([plaintext]).pipeThrough(encryptStream)),
      );
      const decryptStream = new TransformStream(createDecryptTransformer(
        KEY16,
        { ciphertextSegmentSize: 64 },
        { initialSegmentIndex },
      ));
      const roundTripped = concatBytes(
        await collect(from([ciphertext]).pipeThrough(decryptStream)),
      );
      expect(roundTripped).toEqual(plaintext);
    }
  });

  it("rejects a non-final segment at the last index without emitting", async () => {
    // 49 bytes at segment size 64 with a later-segment capacity of 48 forces
    // a non-final segment at index 2^32 - 1, which must error before output.
    const encryptStream = new TransformStream(createEncryptTransformer(
      KEY16,
      { ciphertextSegmentSize: 64 },
      { initialSegmentIndex: 2 ** 32 - 1 },
    ));
    const encryptResult = await collectUntilError(
      from([pattern(49)]).pipeThrough(encryptStream),
    );
    expect(encryptResult.chunks).toEqual([]);
    expect(encryptResult.error).toBeInstanceOf(RangeError);

    // A valid two-segment ciphertext read starting at the last index would
    // need a non-final segment there; no plaintext may be released.
    const ciphertext = await encryptBytes(pattern(100), KEY16, {
      ciphertextSegmentSize: 64,
    });
    const decryptStream = new TransformStream(createDecryptTransformer(
      KEY16,
      { ciphertextSegmentSize: 64 },
      { initialSegmentIndex: 2 ** 32 - 1 },
    ));
    const decryptResult = await collectUntilError(
      from([ciphertext]).pipeThrough(decryptStream),
    );
    expect(decryptResult.chunks).toEqual([]);
    expect(decryptResult.error).toBeInstanceOf(DecryptError);
  });

  it("rejects a cryptographically valid empty final segment after the first", async () => {
    const ciphertext = await encryptBytes(pattern(25), KEY16, {
      ciphertextSegmentSize: 64,
    });
    // Replace the second segment with a valid tag for an empty final segment
    // at index 1, derived from the header salt exactly as the format does.
    const salt = ciphertext.slice(1, 17);
    const noncePrefix = ciphertext.slice(17, 24);
    const hkdfKey = await crypto.subtle.importKey(
      "raw",
      KEY16.slice(),
      { name: "HKDF" },
      false,
      ["deriveKey"],
    );
    const streamKey = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: new Uint8Array(0) },
      hkdfKey,
      { name: "AES-GCM", length: 128 },
      false,
      ["encrypt"],
    );
    const nonce = new Uint8Array(12);
    nonce.set(noncePrefix, 0);
    new DataView(nonce.buffer).setUint32(7, 1, false);
    nonce[11] = 1;
    const emptyTag = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, tagLength: 128 },
      streamKey,
      new Uint8Array(0),
    ));
    const crafted = concatBytes([ciphertext.subarray(0, 64), emptyTag]);
    await expect(decryptBytes(crafted, KEY16, { ciphertextSegmentSize: 64 }))
      .rejects.toBeInstanceOf(DecryptError);
  });

  it("handles a completely empty input stream with no transform calls", async () => {
    const ciphertext = concatBytes(await collect(from([]).pipeThrough(encrypt(KEY16))));
    expect(ciphertext.byteLength).toBe(40);
    await expect(collect(from([]).pipeThrough(decrypt(KEY16))))
      .rejects.toBeInstanceOf(DecryptError);

    const failing = new TransformStream(createEncryptTransformer(KEY16, undefined, {
      randomBytes: () => {
        throw new Error("no randomness");
      },
    }));
    await expect(collect(from([]).pipeThrough(failing))).rejects.toThrow("no randomness");
  });

  it("cancel during start prevents any later output", async () => {
    const enqueued: Uint8Array[] = [];
    const controller = {
      enqueue: (chunk: Uint8Array) => enqueued.push(chunk),
    } as unknown as TransformStreamDefaultController<Uint8Array>;

    const encryptTransformer = createEncryptTransformer(KEY16, undefined);
    const encryptStart = encryptTransformer.start!(controller) as Promise<void>;
    encryptTransformer.cancel(undefined);
    await encryptStart;
    await encryptTransformer.transform!(pattern(10), controller);
    await encryptTransformer.flush!(controller);

    const decryptTransformer = createDecryptTransformer(KEY16, undefined);
    const decryptStart = decryptTransformer.start!(controller) as Promise<void>;
    decryptTransformer.cancel(undefined);
    await decryptStart;
    await decryptTransformer.transform!(pattern(50), controller);
    await decryptTransformer.flush!(controller);

    expect(enqueued).toEqual([]);
  });

  it("validates queuing strategies and forwards them", () => {
    expect(() => encrypt(KEY16, { writableStrategy: { highWaterMark: -1 } }))
      .toThrow(RangeError);
    expect(() => decrypt(KEY16, { readableStrategy: { highWaterMark: -1 } }))
      .toThrow(RangeError);
    const stream = encrypt(KEY16, {
      writableStrategy: { highWaterMark: 5 },
      readableStrategy: { highWaterMark: 3 },
    });
    expect(stream.writable.getWriter().desiredSize).toBe(5);
  });

  it("rejects a short internal random byte source", async () => {
    const stream = new TransformStream(createEncryptTransformer(KEY16, undefined, {
      randomBytes: () => new Uint8Array(3),
    }));
    await expect(collect(from([pattern(1)]).pipeThrough(stream)))
      .rejects.toBeInstanceOf(RangeError);
  });

  it("uses the identical DecryptError message for every failure cause", async () => {
    const ciphertext = await encryptBytes(pattern(100), KEY16, {
      ciphertextSegmentSize: 64,
    });
    const tampered = ciphertext.slice();
    tampered.set([tampered[30]! ^ 1], 30);
    const messages = new Set<string>();
    for (const attempt of [
      () => decryptBytes(tampered, KEY16, { ciphertextSegmentSize: 64 }),
      () => decryptBytes(ciphertext.subarray(0, 70), KEY16, { ciphertextSegmentSize: 64 }),
      () => decryptBytes(ciphertext, KEY32, { ciphertextSegmentSize: 64 }),
      () => decryptBytes(concatBytes([ciphertext, new Uint8Array([1])]), KEY16, {
        ciphertextSegmentSize: 64,
      }),
    ]) {
      const error = await attempt().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(DecryptError);
      messages.add((error as Error).message);
    }
    expect(messages.size).toBe(1);
  });
});

describe("cancellation during key derivation", () => {
  function stubDeriveKey(): { release: () => void, called: () => boolean } {
    let release!: (key: CryptoKey) => void;
    let wasCalled = false;
    const stub = {
      subtle: {
        importKey: crypto.subtle.importKey.bind(crypto.subtle),
        deriveKey: () => {
          wasCalled = true;
          return new Promise<CryptoKey>((resolve) => {
            release = resolve;
          });
        },
        encrypt: crypto.subtle.encrypt.bind(crypto.subtle),
        decrypt: crypto.subtle.decrypt.bind(crypto.subtle),
      },
      getRandomValues: crypto.getRandomValues.bind(crypto),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: stub, configurable: true });
    return {
      release: () => {
        Object.defineProperty(globalThis, "crypto", original!);
        release({} as CryptoKey);
      },
      called: () => wasCalled,
    };
  }

  const controllerStub = {
    enqueue: () => undefined,
  } as unknown as TransformStreamDefaultController<Uint8Array>;

  it("encrypt start cancelled during derivation cleans up", async () => {
    const stub = stubDeriveKey();
    const transformer = createEncryptTransformer(KEY16, undefined);
    const starting = transformer.start!(controllerStub) as Promise<void>;
    await vi.waitFor(() => expect(stub.called()).toBe(true));
    transformer.cancel(undefined);
    stub.release();
    await starting;
    await transformer.flush!(controllerStub);
  });

  it("decrypt transform cancelled during derivation cleans up", async () => {
    const ciphertext = await encryptBytes(pattern(10), KEY16, {
      ciphertextSegmentSize: 64,
    });
    const stub = stubDeriveKey();
    const transformer = createDecryptTransformer(KEY16, { ciphertextSegmentSize: 64 });
    await transformer.start!(controllerStub);
    const transforming = transformer.transform!(ciphertext, controllerStub) as Promise<void>;
    await vi.waitFor(() => expect(stub.called()).toBe(true));
    transformer.cancel(undefined);
    stub.release();
    await transforming;
    await transformer.flush!(controllerStub);
  });

  it("decrypt transform stops after cancellation during segment decryption", async () => {
    const ciphertext = await encryptBytes(pattern(100), KEY16, {
      ciphertextSegmentSize: 64,
    });
    let releaseDecrypt!: (value: ArrayBuffer) => void;
    const stub = {
      subtle: {
        importKey: crypto.subtle.importKey.bind(crypto.subtle),
        deriveKey: crypto.subtle.deriveKey.bind(crypto.subtle),
        encrypt: crypto.subtle.encrypt.bind(crypto.subtle),
        decrypt: () => new Promise<ArrayBuffer>((resolve) => {
          releaseDecrypt = resolve;
        }),
      },
      getRandomValues: crypto.getRandomValues.bind(crypto),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: stub, configurable: true });
    let transformer: ReturnType<typeof createDecryptTransformer>;
    try {
      transformer = createDecryptTransformer(KEY16, { ciphertextSegmentSize: 64 });
    }
    finally {
      Object.defineProperty(globalThis, "crypto", original!);
    }
    const enqueued: Uint8Array[] = [];
    const controller = {
      enqueue: (chunk: Uint8Array) => enqueued.push(chunk),
    } as unknown as TransformStreamDefaultController<Uint8Array>;
    await transformer.start!(controller);
    const transforming = transformer.transform!(ciphertext, controller) as Promise<void>;
    await vi.waitFor(() => expect(releaseDecrypt).toBeTypeOf("function"));
    transformer.cancel(undefined);
    releaseDecrypt(pattern(24).buffer as ArrayBuffer);
    await transforming;
    expect(enqueued).toEqual([]);
  });
});
