import { describe, expect, it } from "vitest";
import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import { BASE64_ALPHABETS, base64, decode as base64Decode, encode as base64Encode } from "./base64.js";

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

async function encode(codec: ReturnType<typeof base64>, bytes: Uint8Array, split = 0): Promise<string> {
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

async function decode(codec: ReturnType<typeof base64>, text: string, split = 0, asBytes = false): Promise<Uint8Array> {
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

describe("base64 codec", () => {
  it("matches RFC 4648 Base64 and Base64URL vectors across chunk splits", async () => {
    const vectors: ReadonlyArray<[string, string]> = [
      ["", ""],
      ["f", "Zg=="],
      ["fo", "Zm8="],
      ["foo", "Zm9v"],
      ["foob", "Zm9vYg=="],
      ["fooba", "Zm9vYmE="],
      ["foobar", "Zm9vYmFy"],
    ];

    for (const [plain, expected] of vectors) {
      const bytes = textEncoder.encode(plain);
      expect(await encode(base64(), bytes, 1)).toBe(expected);
      expect(await encode(base64(), bytes, 0)).toBe(expected);
      expect(await decode(base64(), expected, 1)).toEqual(bytes);
      expect(await decode(base64(), expected, 1, true)).toEqual(bytes);
      expect(await encode(base64({ omitPadding: true }), bytes, 1)).toBe(expected.replace(/=+$/, ""));
      expect(await decode(base64(), expected.replace(/=+$/, ""), 1)).toEqual(bytes);
    }
    expect(await decode(base64(), "", 0)).toEqual(new Uint8Array(0));

    const binary = new Uint8Array([0xfb, 0xff, 0xbf]);
    expect(await encode(base64(), binary)).toBe("+/+/");
    expect(await encode(base64({ alphabet: "base64url", omitPadding: true }), binary)).toBe("-_-_");
    expect(await decode(base64({ alphabet: "base64url" }), "-_-_", 1)).toEqual(binary);

    const custom = base64({ alphabet: BASE64_ALPHABETS.base64url });
    expect(await encode(custom, binary, 1)).toBe("-_-_");
  });

  it("handles whitespace, strict validation, and invalid inputs", async () => {
    expect(await decode(base64(), "Zm9v\r\n\t YmFy", 1)).toEqual(textEncoder.encode("foobar"));
    await expect(decode(base64({ ignoreWhitespace: false }), "Zm9v YmFy")).rejects.toThrow(SyntaxError);

    const strict = base64({ lastChunkHandling: "strict" });
    await expect(decode(strict, "Zg")).rejects.toThrow(SyntaxError);
    await expect(decode(strict, "Zh==")).rejects.toThrow(SyntaxError);
    await expect(decode(strict, "Zm9=")).rejects.toThrow(SyntaxError);

    await expect(decode(base64(), "Z")).rejects.toThrow(SyntaxError);
    await expect(decode(base64(), "Zg=")).rejects.toThrow(SyntaxError);
    await expect(decode(base64(), "Zg==AA")).rejects.toThrow(SyntaxError);
    await expect(decode(base64(), "Z=g=")).rejects.toThrow(SyntaxError);
    await expect(decode(base64(), "Z===")).rejects.toThrow(SyntaxError);
    await expect(decode(base64(), "Zm9v!")).rejects.toThrow(SyntaxError);
    await expect(decode(base64(), "\u0080")).rejects.toThrow(SyntaxError);

    expect(() => base64({ lastChunkHandling: "bad" as "loose" })).toThrow(RangeError);
  });

  it("encode()/decode() shorthands merge codec and stream options in one call", async () => {
    expect(base64Encode()).toBeInstanceOf(BaseNEncoderStream);
    expect(base64Decode()).toBeInstanceOf(BaseNDecoderStream);

    const encodedParts: string[] = [];
    for await (const part of streamFrom([textEncoder.encode("foobar")]).pipeThrough(
      base64Encode({ omitPadding: true, lineLength: 4 }),
    )) {
      encodedParts.push(part);
    }
    expect(encodedParts.join("")).toBe("Zm9v\nYmFy");

    const decodedParts: Uint8Array[] = [];
    for await (const part of streamFrom(["Zm9v", "YmFy"]).pipeThrough(base64Decode({ mode: "record" }))) {
      decodedParts.push(part);
    }
    expect(decodedParts).toEqual([textEncoder.encode("foo"), textEncoder.encode("bar")]);

    const viewEncoded: string[] = [];
    for await (const part of streamFrom([new DataView(textEncoder.encode("foo").buffer)]).pipeThrough(
      base64Encode<DataView>(),
    )) {
      viewEncoded.push(part);
    }
    expect(viewEncoded.join("")).toBe("Zm9v");

    const byteDecoded: Uint8Array[] = [];
    for await (const part of streamFrom([textEncoder.encode("Zm9v")]).pipeThrough(base64Decode<Uint8Array>())) {
      byteDecoded.push(part);
    }
    expect(byteDecoded).toEqual([textEncoder.encode("foo")]);
  });
});
