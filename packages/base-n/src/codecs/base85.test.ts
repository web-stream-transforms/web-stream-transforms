import { describe, expect, it } from "vitest";
import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import { BASE85_ALPHABETS, base85, decode as base85Decode, encode as base85Encode } from "./base85.js";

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

async function encode(codec: ReturnType<typeof base85>, bytes: Uint8Array, split = 0): Promise<string> {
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

async function decode(codec: ReturnType<typeof base85>, text: string, split = 0, asBytes = false): Promise<Uint8Array> {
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

describe("base85 codec", () => {
  it("supports Ascii85 with z-shortcut, partial tails, and <~...~> delimiters", async () => {
    const codec = base85({ variant: "ascii85", delimiters: true });
    expect(await encode(codec, new Uint8Array(0))).toBe("<~~>");
    expect(await decode(codec, " <~~> ", 1)).toEqual(new Uint8Array(0));
    expect(await decode(base85(), "", 0)).toEqual(new Uint8Array(0));

    for (const sample of [
      new Uint8Array([0, 0, 0, 0]),
      new Uint8Array([0, 0, 0, 0, 0x41]),
      new Uint8Array([0x41, 0x42]),
      new Uint8Array([0x41, 0x42, 0x43]),
      new Uint8Array([0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47]),
    ]) {
      const enc1 = await encode(codec, sample, 1);
      const encFull = await encode(codec, sample, 0);
      expect(enc1).toBe(encFull);
      expect(await decode(codec, ` ${enc1.slice(0, 3)}\n${enc1.slice(3)} `, 1, true)).toEqual(sample);
    }
  });

  it("supports Z85 and RFC 1924 variants", async () => {
    const z85Bytes = new Uint8Array([0x86, 0x4f, 0xd2, 0x6f, 0xb5, 0x59, 0xf7, 0x5b]);
    expect(await encode(base85({ variant: "z85" }), z85Bytes, 1)).toBe("HelloWorld");
    expect(await decode(base85({ variant: "z85" }), "HelloWorld", 1)).toEqual(z85Bytes);
    await expect(encode(base85({ variant: "z85" }), new Uint8Array(3))).rejects.toThrow(RangeError);
    await expect(decode(base85({ variant: "z85" }), "HelloW")).rejects.toThrow(SyntaxError);

    const rfc = base85({ variant: "rfc1924" });
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 255, 254]);
    const enc = await encode(rfc, bytes, 1);
    expect(await decode(rfc, enc, 1)).toEqual(bytes);
    expect(BASE85_ALPHABETS.rfc1924.length).toBe(85);
  });

  it("rejects malformed delimiters, overflow, stray z, and invalid options", async () => {
    const delimited = base85({ variant: "ascii85", delimiters: true });
    await expect(decode(delimited, "5l~>")).rejects.toThrow(SyntaxError);
    await expect(decode(delimited, "<x5l~>")).rejects.toThrow(SyntaxError);
    await expect(decode(delimited, "<~5l~x")).rejects.toThrow(SyntaxError);
    await expect(decode(delimited, "<~5l~>extra")).rejects.toThrow(SyntaxError);
    await expect(decode(delimited, "<~5l")).rejects.toThrow(SyntaxError);

    await expect(decode(base85(), "5z")).rejects.toThrow(SyntaxError);
    await expect(decode(base85(), "uuuuu")).rejects.toThrow(SyntaxError);
    await expect(decode(base85(), "5")).rejects.toThrow(SyntaxError);
    await expect(decode(base85(), "~~~")).rejects.toThrow(SyntaxError);
    await expect(decode(base85(), "\u0080")).rejects.toThrow(SyntaxError);

    expect(() => base85({ variant: "bad" as "ascii85" })).toThrow(RangeError);
    expect(() => base85({ variant: "z85", delimiters: true })).toThrow(RangeError);
  });

  it("encode()/decode() shorthands merge codec and stream options in one call", async () => {
    expect(base85Encode()).toBeInstanceOf(BaseNEncoderStream);
    expect(base85Decode()).toBeInstanceOf(BaseNDecoderStream);

    const bytesA = textEncoder.encode("test");
    const bytesB = textEncoder.encode("data");
    const expectedA = await encode(base85({ variant: "z85" }), bytesA);
    const expectedB = await encode(base85({ variant: "z85" }), bytesB);

    const encodedParts: string[] = [];
    for await (const part of streamFrom([bytesA]).pipeThrough(base85Encode({ variant: "z85", lineLength: 2 }))) {
      encodedParts.push(part);
    }
    expect(encodedParts.join("")).toBe(
      `${expectedA.slice(0, 2)}\n${expectedA.slice(2, 4)}\n${expectedA.slice(4)}`,
    );

    const decodedParts: Uint8Array[] = [];
    for await (const part of streamFrom([expectedA, expectedB]).pipeThrough(
      base85Decode({ variant: "z85", mode: "record" }),
    )) {
      decodedParts.push(part);
    }
    expect(decodedParts).toEqual([bytesA, bytesB]);

    const viewEncoded: string[] = [];
    for await (const part of streamFrom([new DataView(bytesA.buffer, bytesA.byteOffset, bytesA.byteLength)]).pipeThrough(
      base85Encode<DataView>({ variant: "z85" }),
    )) {
      viewEncoded.push(part);
    }
    expect(viewEncoded.join("")).toBe(expectedA);

    const byteDecoded: Uint8Array[] = [];
    for await (const part of streamFrom([textEncoder.encode(expectedA)]).pipeThrough(
      base85Decode<Uint8Array>({ variant: "z85" }),
    )) {
      byteDecoded.push(part);
    }
    expect(byteDecoded).toEqual([bytesA]);
  });
});
