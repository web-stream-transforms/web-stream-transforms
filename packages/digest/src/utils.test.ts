import { describe, expect, it } from "vitest";
import { toUint8Array } from "./utils.js";

describe("toUint8Array", () => {
  it("returns plain Uint8Array chunks as-is", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(toUint8Array(bytes)).toBe(bytes);
  });

  it("converts views and ArrayBuffers into Uint8Array views", () => {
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

  it("rejects non-BufferSource inputs with a TypeError", () => {
    expect(() => toUint8Array("not-a-buffer" as unknown as AllowSharedBufferSource)).toThrow(TypeError);
    expect(() => toUint8Array(42 as unknown as AllowSharedBufferSource)).toThrow(TypeError);
  });
});
