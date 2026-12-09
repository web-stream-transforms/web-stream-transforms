import { describe, expect, it } from "vitest";
import { toUint8Array } from "./utils.js";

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
});
