import { describe, expect, it } from "vitest";
import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import { BASE32_ALPHABETS, base32, decode as base32Decode, encode as base32Encode } from "./base32.js";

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

async function encode(codec: ReturnType<typeof base32>, bytes: Uint8Array, split = 0): Promise<string> {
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

async function decode(codec: ReturnType<typeof base32>, text: string, split = 0, asBytes = false): Promise<Uint8Array> {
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

describe("base32 codec", () => {
  it("matches RFC 4648 Base32 and Base32hex vectors across 1-byte/1-char splits", async () => {
    const rfcVectors: ReadonlyArray<[string, string]> = [
      ["", ""],
      ["f", "MY======"],
      ["fo", "MZXQ===="],
      ["foo", "MZXW6==="],
      ["foob", "MZXW6YQ="],
      ["fooba", "MZXW6YTB"],
      ["foobar", "MZXW6YTBOI======"],
    ];
    for (const [plain, expected] of rfcVectors) {
      const bytes = textEncoder.encode(plain);
      expect(await encode(base32(), bytes, 1)).toBe(expected);
      expect(await encode(base32(), bytes, 0)).toBe(expected);
      expect(await decode(base32(), expected, 1)).toEqual(bytes);
      expect(await decode(base32(), expected.toLowerCase(), 1, true)).toEqual(bytes);
      expect(await encode(base32({ omitPadding: true }), bytes, 1)).toBe(expected.replace(/=+$/, ""));
      expect(await decode(base32(), expected.replace(/=+$/, ""), 1)).toEqual(bytes);
    }
    expect(await decode(base32(), "", 0)).toEqual(new Uint8Array(0));

    const hexVectors: ReadonlyArray<[string, string]> = [
      ["", ""],
      ["f", "CO======"],
      ["fo", "CPNG===="],
      ["foo", "CPNMU==="],
      ["foob", "CPNMUOG="],
      ["fooba", "CPNMUOJ1"],
      ["foobar", "CPNMUOJ1E8======"],
    ];
    for (const [plain, expected] of hexVectors) {
      const bytes = textEncoder.encode(plain);
      expect(await encode(base32({ alphabet: "base32hex" }), bytes, 1)).toBe(expected);
      expect(await decode(base32({ alphabet: "base32hex" }), expected, 1)).toEqual(bytes);
    }
  });

  it("supports Crockford Base32 aliases, hyphens, custom alphabets, and whitespace", async () => {
    const sample = new Uint8Array([0x00, 0x01, 0xff, 0x10, 0x20, 0x30, 0x40]);
    const crock = base32({ alphabet: "crockford", ignoreWhitespace: true });
    const encoded = await encode(crock, sample, 2);
    expect(encoded).not.toContain("=");
    const mangled = ` ${encoded.replace(/0/g, "o").replace(/1/g, "I").slice(0, 4)}-${encoded.replace(/0/g, "O").replace(/1/g, "l").slice(4)}\n`;
    expect(await decode(crock, mangled, 1)).toEqual(sample);

    const customAlpha = BASE32_ALPHABETS.rfc4648.toLowerCase();
    const custom = base32({ alphabet: customAlpha, caseInsensitive: true });
    const encCustom = await encode(custom, textEncoder.encode("foo"), 1);
    expect(encCustom).toBe("mzxw6===");
    expect(await decode(custom, "MZXW6===", 1)).toEqual(textEncoder.encode("foo"));
  });

  it("enforces strict mode and rejects invalid padding/characters", async () => {
    const strict = base32({ lastChunkHandling: "strict" });
    await expect(decode(strict, "MY")).rejects.toThrow(SyntaxError);
    await expect(decode(strict, "MZ======")).rejects.toThrow(SyntaxError);
    await expect(decode(strict, "MZXR====")).rejects.toThrow(SyntaxError);
    await expect(decode(strict, "MZXW7===")).rejects.toThrow(SyntaxError);
    await expect(decode(strict, "MZXW6YR=")).rejects.toThrow(SyntaxError);

    await expect(decode(base32(), "MY===")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "MY======AA")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "MY==A===")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "MZX=Q===")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "M")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "MZX")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "MZXW6Y")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "M=======")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "MZX=====")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "MZXW6Y==")).rejects.toThrow(SyntaxError);
    await expect(decode(base32({ caseInsensitive: false }), "mzxw6===")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "!")).rejects.toThrow(SyntaxError);
    await expect(decode(base32(), "\u0080")).rejects.toThrow(SyntaxError);
    expect(() => base32({ lastChunkHandling: "bad" as "loose" })).toThrow(RangeError);
  });

  it("encode()/decode() shorthands merge codec and stream options in one call", async () => {
    expect(base32Encode()).toBeInstanceOf(BaseNEncoderStream);
    expect(base32Decode()).toBeInstanceOf(BaseNDecoderStream);

    const encodedParts: string[] = [];
    for await (const part of streamFrom([textEncoder.encode("foobar")]).pipeThrough(
      base32Encode({ omitPadding: true, lineLength: 4 }),
    )) {
      encodedParts.push(part);
    }
    expect(encodedParts.join("")).toBe("MZXW\n6YTB\nOI");

    const decodedParts: Uint8Array[] = [];
    for await (const part of streamFrom(["MZXW6===", "MZXW6YQ="]).pipeThrough(base32Decode({ mode: "record" }))) {
      decodedParts.push(part);
    }
    expect(decodedParts).toEqual([textEncoder.encode("foo"), textEncoder.encode("foob")]);

    const viewEncoded: string[] = [];
    for await (const part of streamFrom([new DataView(textEncoder.encode("foo").buffer)]).pipeThrough(
      base32Encode<DataView>(),
    )) {
      viewEncoded.push(part);
    }
    expect(viewEncoded.join("")).toBe("MZXW6===");

    const byteDecoded: Uint8Array[] = [];
    for await (const part of streamFrom([textEncoder.encode("MZXW6===")]).pipeThrough(base32Decode<Uint8Array>())) {
      byteDecoded.push(part);
    }
    expect(byteDecoded).toEqual([textEncoder.encode("foo")]);
  });
});
