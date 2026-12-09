import { describe, expect, it } from "vitest";
import { concatTwoBytes, toUint8Array, validateAsciiAlphabet } from "./utils.js";

describe("utils", () => {
  it("converts BufferSource values and rejects invalid inputs in toUint8Array", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(toUint8Array(bytes)).toBe(bytes);

    const view = new DataView(bytes.buffer, 1, 2);
    expect(toUint8Array(view)).toEqual(new Uint8Array([2, 3]));

    const ab = new Uint8Array([4, 5]).buffer;
    expect(toUint8Array(ab)).toEqual(new Uint8Array([4, 5]));

    expect(() => toUint8Array("not-a-buffer" as unknown as BufferSource)).toThrow(TypeError);
  });

  it("concatenates two Uint8Arrays including empty fast paths", () => {
    expect(concatTwoBytes(new Uint8Array([1]), new Uint8Array([2]))).toEqual(new Uint8Array([1, 2]));
    expect(concatTwoBytes(new Uint8Array(0), new Uint8Array([2]))).toEqual(new Uint8Array([2]));
    expect(concatTwoBytes(new Uint8Array([1]), new Uint8Array(0))).toEqual(new Uint8Array([1]));
  });

  it("validates ASCII alphabets", () => {
    expect(() => validateAsciiAlphabet("ab", 3, "Test")).toThrow(RangeError);
    expect(() => validateAsciiAlphabet("a\u0080", 2, "Test")).toThrow(RangeError);
    expect(() => validateAsciiAlphabet("a=", 2, "Test", "=")).toThrow(RangeError);
    expect(() => validateAsciiAlphabet("aa", 2, "Test")).toThrow(RangeError);
  });
});
