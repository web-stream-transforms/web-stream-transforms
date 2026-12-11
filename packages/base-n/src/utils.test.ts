// Test-only: node:vm provides a genuine second realm. Runtime code in
// this package imports no node:* modules, and tests are excluded from
// the build.
import { runInNewContext } from "node:vm";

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

    const u16 = new Uint16Array(new Uint8Array([1, 2]).buffer);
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

    // Non-zero byteOffset (for example a pooled Node.js Buffer) and
    // SharedArrayBuffer-backed subclasses normalize/copy correctly, without
    // invoking subclass slice() behavior.
    const pooled = new SubBytes(new Uint8Array([9, 1, 2, 3, 9]).buffer, 1, 3);
    expect(toUint8Array(pooled)).toEqual(new Uint8Array([1, 2, 3]));
    const sharedSub = Object.setPrototypeOf(
      new Uint8Array(new SharedArrayBuffer(3)),
      SubBytes.prototype,
    ) as SubBytes;
    sharedSub.set([4, 5, 6]);
    const copiedSub = toUint8Array(sharedSub);
    expect(copiedSub).toEqual(new Uint8Array([4, 5, 6]));
    expect(Object.getPrototypeOf(copiedSub)).toBe(Uint8Array.prototype);
    sharedSub.set([99, 99, 99]);
    expect(copiedSub).toEqual(new Uint8Array([4, 5, 6]));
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
    expect(() => toUint8Array(fakeArrayBuffer)).toThrow(TypeError);
    expect(() => toUint8Array(fakeArrayBuffer)).toThrow("Expected an AllowSharedBufferSource");
    expect(() => toUint8Array(fakeSharedBuffer)).toThrow(TypeError);
    expect(() => toUint8Array(fakeSharedBuffer)).toThrow("Expected an AllowSharedBufferSource");
    const fakeView = Object.create(Uint8Array.prototype) as AllowSharedBufferSource;
    expect(() => toUint8Array(fakeView)).toThrow(TypeError);
    expect(() => toUint8Array(fakeView)).toThrow("Expected an AllowSharedBufferSource");
  });

  it("accepts genuine cross-realm buffers and views, copying shared ones", () => {
    const cross = runInNewContext(`(() => {
      const buffer = new Uint8Array([1, 2, 3]).buffer;
      const sab = new SharedArrayBuffer(4);
      const sharedView = new Uint8Array(sab);
      sharedView.set([4, 5, 6, 7]);
      const view = new Uint8Array([8, 9, 10]);
      return { buffer, sab, sharedView, view };
    })()`) as {
      buffer: ArrayBuffer
      sab: SharedArrayBuffer
      sharedView: Uint8Array
      view: Uint8Array
    };
    // Sanity: these really are from another realm, so instanceof fails and
    // only the brand checks can recognize them.
    expect(cross.buffer instanceof ArrayBuffer).toBe(false);
    expect(cross.sab instanceof SharedArrayBuffer).toBe(false);
    expect(cross.view instanceof Uint8Array).toBe(false);

    expect(toUint8Array(cross.buffer)).toEqual(new Uint8Array([1, 2, 3]));
    const fromView = toUint8Array(cross.view);
    expect(fromView).toEqual(new Uint8Array([8, 9, 10]));
    expect(Object.getPrototypeOf(fromView)).toBe(Uint8Array.prototype);

    const fromSharedView = toUint8Array(cross.sharedView);
    expect(fromSharedView).toEqual(new Uint8Array([4, 5, 6, 7]));
    const fromSharedBuffer = toUint8Array(cross.sab);
    expect(fromSharedBuffer).toEqual(new Uint8Array([4, 5, 6, 7]));

    // Sub-views with non-zero byteOffset/byteLength keep their window.
    const crossSubView = runInNewContext(
      "new Uint8Array(new Uint8Array([9, 7, 8, 9]).buffer, 1, 2)",
    ) as Uint8Array;
    expect(toUint8Array(crossSubView)).toEqual(new Uint8Array([7, 8]));

    cross.sharedView.set([99, 99, 99, 99]);
    expect(fromSharedView).toEqual(new Uint8Array([4, 5, 6, 7]));
    expect(fromSharedBuffer).toEqual(new Uint8Array([4, 5, 6, 7]));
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
