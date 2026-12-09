/** Empty byte array sentinel reused to avoid unnecessary allocations. */
export const EMPTY_BYTES = new Uint8Array(0);

/** Converts any `AllowSharedBufferSource` (`ArrayBuffer`, `SharedArrayBuffer`, or `ArrayBufferView`) into a plain `Uint8Array` view. */
export function toUint8Array(source: AllowSharedBufferSource): Uint8Array {
  if (source instanceof Uint8Array && Object.getPrototypeOf(source) === Uint8Array.prototype) {
    return source;
  }
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }
  if (source instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer)) {
    return new Uint8Array(source);
  }
  throw new TypeError("Expected a BufferSource (Uint8Array, ArrayBufferView, or ArrayBuffer)");
}
