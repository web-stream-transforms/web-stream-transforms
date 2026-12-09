import { describe, expect, it } from "vitest";
import {
  BaseNDecoderStream,
  BaseNEncoderStream,
  base32,
  base58,
  base64,
  base85,
  decode,
  encode,
  hex,
} from "./index.js";
import { base32 as subBase32 } from "./codecs/base32.js";
import { base58 as subBase58 } from "./codecs/base58.js";
import { base64 as subBase64 } from "./codecs/base64.js";
import { base85 as subBase85 } from "./codecs/base85.js";
import { hex as subHex } from "./codecs/hex.js";

describe("@web-stream-transforms/base-n index exports", () => {
  it("re-exports stream classes and codec factories", () => {
    expect(BaseNEncoderStream).toBeTypeOf("function");
    expect(BaseNDecoderStream).toBeTypeOf("function");
    expect(encode(base64())).toBeInstanceOf(BaseNEncoderStream);
    expect(decode(base64())).toBeInstanceOf(BaseNDecoderStream);
    expect(hex().name).toBe(subHex().name);
    expect(base32().name).toBe(subBase32().name);
    expect(base58().name).toBe(subBase58().name);
    expect(base64().name).toBe(subBase64().name);
    expect(base85().name).toBe(subBase85().name);
  });
});
