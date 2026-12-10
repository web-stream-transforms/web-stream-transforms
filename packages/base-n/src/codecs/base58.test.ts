import { describe, expect, it } from "vitest";
import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import { BASE58_ALPHABETS, base58, decode as base58Decode, encode as base58Encode } from "./base58.js";
import { hex } from "./hex.js";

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

async function encode(codec: ReturnType<typeof base58>, bytes: Uint8Array, split = 0): Promise<string> {
  const chunks: Uint8Array[] = [];
  if (split > 0) {
    for (let i = 0; i < bytes.byteLength; i += split) {
      chunks.push(bytes.subarray(i, i + split));
    }
  }
  else {
    chunks.push(bytes);
  }
  let out = "";
  for await (const part of streamFrom(chunks).pipeThrough(new BaseNEncoderStream(codec))) {
    out += part;
  }
  return out;
}

async function decode(codec: ReturnType<typeof base58>, text: string, split = 0, asBytes = false): Promise<Uint8Array> {
  const chunks: Array<string | Uint8Array> = [];
  if (asBytes) {
    const raw = textEncoder.encode(text);
    for (let i = 0; i < raw.byteLength; i += split || raw.byteLength || 1) {
      chunks.push(raw.subarray(i, i + (split || raw.byteLength)));
    }
  }
  else if (split > 0) {
    for (let i = 0; i < text.length; i += split) {
      chunks.push(text.slice(i, i + split));
    }
  }
  else {
    chunks.push(text);
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const part of streamFrom(chunks).pipeThrough(new BaseNDecoderStream(codec))) {
    parts.push(part);
    total += part.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

describe("base58 / base58check codec", () => {
  it("encodes and decodes Bitcoin, Ripple, Flickr, and custom alphabets", async () => {
    expect(await encode(base58(), new Uint8Array(0))).toBe("");
    expect(await decode(base58(), "")).toEqual(new Uint8Array(0));
    expect(await encode(base58(), textEncoder.encode("Hello World!"), 1)).toBe("2NEpo7TZRRrLZSi2U");
    expect(await decode(base58(), "2NEpo7TZRRrLZSi2U", 1)).toEqual(textEncoder.encode("Hello World!"));

    const withZeros = new Uint8Array([0, 0, 0, 1, 2, 3]);
    for (const preset of ["bitcoin", "ripple", "flickr"] as const) {
      const codec = base58({ alphabet: preset, ignoreWhitespace: true });
      const encoded = await encode(codec, withZeros, 2);
      expect(encoded.startsWith(BASE58_ALPHABETS[preset][0]!.repeat(3))).toBe(true);
      expect(await decode(codec, ` ${encoded}\n`, 1, true)).toEqual(withZeros);
      expect(await decode(codec, ` ${encoded}\n`, 0, false)).toEqual(withZeros);
    }

    const custom = base58({ alphabet: BASE58_ALPHABETS.bitcoin });
    expect(await encode(custom, withZeros)).toBe(await encode(base58(), withZeros));
  });

  it("supports Base58Check encoding and checksum verification", async () => {
    const btcPayload = await decode(hex(), "00010966776006953D5567439E5E39F86A0D273BEE");
    const checkCodec = base58({ check: true });
    expect(checkCodec.name).toBe("base58check");

    const address = await encode(checkCodec, btcPayload, 1);
    expect(address).toBe("16UwLL9Risc3QfPqBUvKofHmBQ7wMtjvM");
    expect(await decode(checkCodec, address, 1)).toEqual(btcPayload);

    await expect(decode(checkCodec, "16UwLL9Risc3QfPqBUvKofHmBQ7wMtjvN")).rejects.toThrow(SyntaxError);
    await expect(decode(checkCodec, "11")).rejects.toThrow(SyntaxError);
  });

  it("enforces maxBytes limits and rejects invalid characters/options", async () => {
    await expect(encode(base58({ maxBytes: 4 }), new Uint8Array(5))).rejects.toThrow(RangeError);
    await expect(decode(base58({ maxBytes: 2 }), "1".repeat(30))).rejects.toThrow(RangeError);
    await expect(decode(base58({ maxBytes: 2 }), "111")).rejects.toThrow(RangeError);
    await expect(decode(base58({ check: true, maxBytes: 2 }), await encode(base58({ check: true }), new Uint8Array([1, 2, 3])))).rejects.toThrow(RangeError);
    await expect(decode(base58(), "0OIl")).rejects.toThrow(SyntaxError);
    await expect(decode(base58(), "\u0080")).rejects.toThrow(SyntaxError);
    expect(() => base58({ maxBytes: 0 })).toThrow(RangeError);
  });

  it("encode()/decode() shorthands merge codec and stream options in one call", async () => {
    expect(base58Encode()).toBeInstanceOf(BaseNEncoderStream);
    expect(base58Decode()).toBeInstanceOf(BaseNDecoderStream);

    const records = [textEncoder.encode("alpha"), textEncoder.encode("beta")];
    const expectedEncoded = await Promise.all(
      records.map(record => encode(base58({ check: true }), record)),
    );
    const encodedParts: string[] = [];
    for await (const part of streamFrom(records).pipeThrough(base58Encode({ check: true, mode: "record" }))) {
      encodedParts.push(part);
    }
    expect(encodedParts).toEqual(expectedEncoded);

    const decodedParts: Uint8Array[] = [];
    for await (const part of streamFrom(encodedParts).pipeThrough(base58Decode({ check: true, mode: "record" }))) {
      decodedParts.push(part);
    }
    expect(decodedParts).toEqual(records);

    const viewEncoded: string[] = [];
    for await (const part of streamFrom([new DataView(textEncoder.encode("foo").buffer)]).pipeThrough(
      base58Encode<DataView>(),
    )) {
      viewEncoded.push(part);
    }
    expect(viewEncoded.join("")).toBe(await encode(base58(), textEncoder.encode("foo")));

    const byteDecoded: Uint8Array[] = [];
    for await (const part of streamFrom([textEncoder.encode(viewEncoded.join(""))]).pipeThrough(
      base58Decode<Uint8Array>(),
    )) {
      byteDecoded.push(part);
    }
    expect(byteDecoded).toEqual([textEncoder.encode("foo")]);
  });
});
