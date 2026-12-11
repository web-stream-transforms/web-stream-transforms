/** Empty byte array sentinel reused to avoid unnecessary allocations. */
export const EMPTY_BYTES = new Uint8Array(0);

/**
 * Converts any `AllowSharedBufferSource` (`ArrayBuffer`, `SharedArrayBuffer`, or
 * `ArrayBufferView`) into a plain `Uint8Array`.
 *
 * Plain `Uint8Array` chunks are returned as-is. Views over a `SharedArrayBuffer`
 * are copied, so later mutation of the shared memory cannot change bytes that
 * were already consumed. Buffers and views from another realm (for example
 * another `vm` context or iframe) are recognized via brand checks rather than
 * `instanceof`, so cross-realm `SharedArrayBuffer` inputs are copied as well.
 */
export function toUint8Array(source: AllowSharedBufferSource): Uint8Array {
  // ArrayBuffer.isView is the outer guard: it brand-checks the internal
  // [[ViewedArrayBuffer]] slot, so spoofed views that merely inherit from
  // Uint8Array.prototype are rejected below instead of slipping through the
  // instanceof check.
  if (ArrayBuffer.isView(source)) {
    if (source instanceof Uint8Array && Object.getPrototypeOf(source) === Uint8Array.prototype) {
      return isSharedBuffer(source.buffer) ? source.slice() : source;
    }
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
  // Fast path for the common case: a same-realm plain ArrayBuffer is never
  // shared. Without it, every ordinary chunk would pay for the brand-check
  // getter throwing (and being caught) below. Cross-realm buffers fail
  // `instanceof` and fall through to the brand check, so semantics are
  // unchanged. (`isArrayBuffer` gets no such fast path: it only runs for
  // non-view inputs, and `instanceof` alone would wrongly accept spoofed
  // objects that merely inherit from `ArrayBuffer.prototype`.)
  if (value instanceof ArrayBuffer) {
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

/** Returns `true` for ASCII whitespace characters (space, tab, LF, FF, CR). */
export function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d;
}

/** Concatenates two `Uint8Array` instances without copying when either is empty. */
export function concatTwoBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.byteLength === 0) {
    return b;
  }
  if (b.byteLength === 0) {
    return a;
  }
  const merged = new Uint8Array(a.byteLength + b.byteLength);
  merged.set(a, 0);
  merged.set(b, a.byteLength);
  return merged;
}

/** Concatenates an array of `Uint8Array` chunks into a single `Uint8Array`. */
export function concatBytes(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  if (totalLength === 0) {
    return EMPTY_BYTES;
  }
  if (chunks.length === 1) {
    return chunks[0]!;
  }
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Validates that an alphabet has the expected length, contains only unique ASCII
 * characters (0x00–0x7f), and does not contain any forbidden characters.
 */
export function validateAsciiAlphabet(
  alphabet: string,
  expectedLength: number,
  codecName: string,
  forbiddenChars = "",
): Int16Array {
  if (alphabet.length !== expectedLength) {
    throw new RangeError(`${codecName} alphabet must have exactly ${expectedLength} characters`);
  }
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i += 1) {
    const code = alphabet.charCodeAt(i);
    if (code >= 128) {
      throw new RangeError(`${codecName} alphabet must contain only ASCII characters`);
    }
    if (forbiddenChars.includes(alphabet.charAt(i))) {
      throw new RangeError(`${codecName} alphabet must not contain "${alphabet[i]}"`);
    }
    if (lookup[code] !== -1) {
      throw new RangeError(`${codecName} alphabet contains duplicate character "${alphabet[i]}"`);
    }
    lookup[code] = i;
  }
  return lookup;
}

/** Iterates over character codes of either a `string` or an ASCII `Uint8Array`. */
export function getInputLength(input: string | Uint8Array): number {
  return typeof input === "string" ? input.length : input.byteLength;
}

/** Reads the character/byte code at `index` from a `string` or `Uint8Array`. */
export function getCodeAt(input: string | Uint8Array, index: number): number {
  return typeof input === "string" ? input.charCodeAt(index) : input[index]!;
}
