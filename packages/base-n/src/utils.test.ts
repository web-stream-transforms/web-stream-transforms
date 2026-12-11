import { describe, expect, it, vi } from "vitest";
import { concatTwoBytes, toUint8Array, validateAsciiAlphabet } from "./utils.js";

describe("utils", () => {
  it("returns plain Uint8Array chunks as-is in toUint8Array", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(toUint8Array(bytes)).toBe(bytes);
  });

  it("converts views and ArrayBuffers into Uint8Array views in toUint8Array", () => {
    const backing = new Uint8Array([9, 2, 3, 9]);
    const view = new DataView(backing.buffer, 1, 2);
    expect(toUint8Array(view)).toEqual(new Uint8Array([2, 3]));

    const u16 = new Uint16Array([0x0201]);
    expect(toUint8Array(u16)).toEqual(new Uint8Array([1, 2]));

    const buffer = new Uint8Array([4, 5]).buffer;
    expect(toUint8Array(buffer)).toEqual(new Uint8Array([4, 5]));
  });

  it("converts Uint8Array subclasses (such as Node.js Buffer) into plain Uint8Array views", () => {
    class SubBytes extends Uint8Array {}
    const sub = new SubBytes([7, 8, 9]);
    const out = toUint8Array(sub);
    expect(out).toEqual(new Uint8Array([7, 8, 9]));
    expect(Object.getPrototypeOf(out)).toBe(Uint8Array.prototype);
    expect(out.buffer).toBe(sub.buffer);
  });

  it("copies SharedArrayBuffer-backed inputs so later shared mutation cannot leak in", () => {
    const sab = new SharedArrayBuffer(4);
    const sharedView = new Uint8Array(sab);
    sharedView.set([1, 2, 3, 4]);

    const fromTypedArray = toUint8Array(sharedView);
    expect(fromTypedArray).not.toBe(sharedView);
    expect(fromTypedArray).toEqual(new Uint8Array([1, 2, 3, 4]));

    const fromDataView = toUint8Array(new DataView(sab, 1, 2));
    expect(fromDataView).toEqual(new Uint8Array([2, 3]));

    const fromBuffer = toUint8Array(sab);
    expect(fromBuffer).toEqual(new Uint8Array([1, 2, 3, 4]));

    sharedView.set([99, 99, 99, 99]);
    expect(fromTypedArray).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(fromDataView).toEqual(new Uint8Array([2, 3]));
    expect(fromBuffer).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it("rejects non-BufferSource inputs with a TypeError in toUint8Array", () => {
    expect(() => toUint8Array("not-a-buffer" as unknown as AllowSharedBufferSource)).toThrow(TypeError);
    expect(() => toUint8Array(42 as unknown as AllowSharedBufferSource)).toThrow(TypeError);
  });

  it("rejects spoofed buffers that only mimic the prototype chain", () => {
    // Brand checks (not instanceof) decide what counts as a buffer, so objects
    // that merely inherit from ArrayBuffer/SharedArrayBuffer prototypes — the
    // mirror image of genuine cross-realm buffers, which fail instanceof but
    // pass the brand check — are rejected with the documented TypeError.
    const fakeArrayBuffer = Object.create(ArrayBuffer.prototype) as AllowSharedBufferSource;
    const fakeSharedBuffer = Object.create(SharedArrayBuffer.prototype) as AllowSharedBufferSource;
    expect(() => toUint8Array(fakeArrayBuffer)).toThrow("Expected an AllowSharedBufferSource");
    expect(() => toUint8Array(fakeSharedBuffer)).toThrow("Expected an AllowSharedBufferSource");
  });

  it("works in environments without SharedArrayBuffer", async () => {
    vi.stubGlobal("SharedArrayBuffer", undefined);
    vi.resetModules();
    try {
      const { toUint8Array: freshToUint8Array } = await import("./utils.js");
      const bytes = new Uint8Array([1, 2, 3]);
      expect(freshToUint8Array(bytes)).toBe(bytes);
      expect(freshToUint8Array(new Uint8Array([4, 5]).buffer)).toEqual(new Uint8Array([4, 5]));
    }
    finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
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
