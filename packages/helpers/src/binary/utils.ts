/** Empty byte array sentinel reused to avoid unnecessary allocations. */
export const EMPTY_BYTES = new Uint8Array(0);

/**
 * Converts any `AllowSharedBufferSource` (`ArrayBuffer`, `SharedArrayBuffer`, or
 * `ArrayBufferView`) into a plain `Uint8Array`.
 *
 * Plain `Uint8Array` chunks are returned as-is. Views over a `SharedArrayBuffer`
 * are copied, so later mutation of the shared memory cannot change bytes that
 * were already consumed or passed downstream. Buffers and views from another
 * realm (for example another `vm` context or iframe) are recognized via brand
 * checks rather than `instanceof`, so cross-realm `SharedArrayBuffer` inputs
 * are copied as well.
 */
export function toUint8Array(source: AllowSharedBufferSource): Uint8Array {
  if (source instanceof Uint8Array && Object.getPrototypeOf(source) === Uint8Array.prototype) {
    return isSharedBuffer(source.buffer) ? source.slice() : source;
  }
  if (ArrayBuffer.isView(source)) {
    const bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    return isSharedBuffer(source.buffer) ? bytes.slice() : bytes;
  }
  const shared = isSharedBuffer(source);
  if (shared || isArrayBuffer(source)) {
    const bytes = new Uint8Array(source);
    return shared ? bytes.slice() : bytes;
  }
  throw new TypeError(
    "Expected an AllowSharedBufferSource (Uint8Array, ArrayBufferView, ArrayBuffer, or SharedArrayBuffer)",
  );
}

// Brand-check getters: invoking them succeeds only for genuine buffers,
// including buffers created in another realm, where `instanceof` would fail.
function byteLengthGetter(prototype: object): (this: unknown) => number {
  const descriptor: PropertyDescriptor = Object.getOwnPropertyDescriptor(prototype, "byteLength")!;
  return Reflect.get(descriptor, "get") as (this: unknown) => number;
}

const arrayBufferByteLength = byteLengthGetter(ArrayBuffer.prototype);
const sharedArrayBufferByteLength = typeof SharedArrayBuffer !== "undefined"
  ? byteLengthGetter(SharedArrayBuffer.prototype)
  : undefined;

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  try {
    arrayBufferByteLength.call(value);
    return true;
  }
  catch {
    return false;
  }
}

function isSharedBuffer(value: unknown): boolean {
  if (sharedArrayBufferByteLength === undefined) {
    return false;
  }
  try {
    sharedArrayBufferByteLength.call(value);
    return true;
  }
  catch {
    return false;
  }
}
