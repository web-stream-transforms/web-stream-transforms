import { describe, expect, it } from "vitest";
import { BaseNDecoderStream } from "../BaseNDecoderStream.js";
import { BaseNEncoderStream } from "../BaseNEncoderStream.js";
import { base16, decode as hexDecode, encode as hexEncode, hex } from "./hex.js";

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

async function encode(codec: ReturnType<typeof hex>, bytes: Uint8Array, split = 0): Promise<string> {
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

async function decode(codec: ReturnType<typeof hex>, text: string, split = 0, asBytes = false): Promise<Uint8Array> {
  const chunks: Array<string | Uint8Array> = [];
  if (asBytes) {
    const raw = textEncoder.encode(text);
    if (split > 0) {
      for (let i = 0; i < raw.byteLength; i += split) {
        chunks.push(raw.subarray(i, i + split));
      }
    }
    else {
      chunks.push(raw);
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

describe("hex / base16 codec", () => {
  it("matches RFC 4648 Base16 test vectors across arbitrary chunk splits", async () => {
    const vectors: ReadonlyArray<[string, string]> = [
      ["", ""],
      ["f", "66"],
      ["fo", "666F"],
      ["foo", "666F6F"],
      ["foob", "666F6F62"],
      ["fooba", "666F6F6261"],
      ["foobar", "666F6F626172"],
    ];

    for (const [plain, upper] of vectors) {
      const bytes = textEncoder.encode(plain);
      expect(await encode(hex({ case: "upper" }), bytes, 1)).toBe(upper);
      expect(await encode(base16(), bytes, 1)).toBe(upper.toLowerCase());
      expect(await decode(hex(), upper, 1)).toEqual(bytes);
      expect(await decode(hex(), upper.toLowerCase(), 1, true)).toEqual(bytes);
    }
  });

  it("handles empty chunks, whitespace option, and rejects invalid inputs", async () => {
    const codec = hex({ ignoreWhitespace: true });
    expect(await decode(codec, "  66\t6f\r\n6f  ", 1)).toEqual(textEncoder.encode("foo"));
    expect(await decode(codec, "  66\t6f\r\n6f  ", 0)).toEqual(textEncoder.encode("foo"));
    expect(await decode(codec, "", 0)).toEqual(new Uint8Array(0));
    expect(await encode(codec, new Uint8Array(0))).toBe("");

    await expect(decode(hex(), "66 6f")).rejects.toThrow(SyntaxError);
    await expect(decode(hex(), "abc")).rejects.toThrow(SyntaxError);
    await expect(decode(hex(), "zz")).rejects.toThrow(SyntaxError);
    expect(() => hex({ case: "mixed" as "lower" })).toThrow(RangeError);
  });

  it("encode()/decode() shorthands merge codec and stream options in one call", async () => {
    expect(hexEncode()).toBeInstanceOf(BaseNEncoderStream);
    expect(hexDecode()).toBeInstanceOf(BaseNDecoderStream);

    const encodedParts: string[] = [];
    for await (const part of streamFrom([textEncoder.encode("foo")]).pipeThrough(
      hexEncode({ case: "upper", lineLength: 2 }),
    )) {
      encodedParts.push(part);
    }
    expect(encodedParts.join("")).toBe("66\n6F\n6F");

    const decodedParts: Uint8Array[] = [];
    for await (const part of streamFrom(["666F", "6F62"]).pipeThrough(hexDecode({ mode: "record" }))) {
      decodedParts.push(part);
    }
    expect(decodedParts).toEqual([textEncoder.encode("fo"), textEncoder.encode("ob")]);

    const viewEncoded: string[] = [];
    for await (const part of streamFrom([new DataView(textEncoder.encode("foo").buffer)]).pipeThrough(
      hexEncode<DataView>({ case: "upper" }),
    )) {
      viewEncoded.push(part);
    }
    expect(viewEncoded.join("")).toBe("666F6F");

    const byteDecoded: Uint8Array[] = [];
    for await (const part of streamFrom([textEncoder.encode("666F6F")]).pipeThrough(hexDecode<Uint8Array>())) {
      byteDecoded.push(part);
    }
    expect(byteDecoded).toEqual([textEncoder.encode("foo")]);
  });
});
