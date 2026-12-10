/**
 * Converts any `AllowSharedBufferSource` (`ArrayBuffer`, `SharedArrayBuffer`, or
 * `ArrayBufferView`) into a `Uint8Array`.
 *
 * Plain `Uint8Array` chunks are returned as-is. Views over a `SharedArrayBuffer`
 * are copied, so later mutation of the shared memory cannot change bytes that
 * were already consumed or passed downstream.
 */
export function toUint8Array(source: AllowSharedBufferSource): Uint8Array {
  if (source instanceof Uint8Array && Object.getPrototypeOf(source) === Uint8Array.prototype) {
    return isSharedBuffer(source.buffer) ? source.slice() : source;
  }
  if (ArrayBuffer.isView(source)) {
    const bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    return isSharedBuffer(source.buffer) ? bytes.slice() : bytes;
  }
  if (source instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer)) {
    const bytes = new Uint8Array(source);
    return isSharedBuffer(source) ? bytes.slice() : bytes;
  }
  throw new TypeError("Expected a BufferSource (Uint8Array, ArrayBufferView, or ArrayBuffer)");
}

function isSharedBuffer(buffer: ArrayBufferLike): boolean {
  return typeof SharedArrayBuffer !== "undefined" && buffer instanceof SharedArrayBuffer;
}
