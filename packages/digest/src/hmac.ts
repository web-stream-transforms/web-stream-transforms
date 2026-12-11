import type { DigestAlgorithm, DigestHasher, HmacCapableAlgorithm } from "./types.js";
import { toUint8Array } from "./utils.js";

export type { HmacCapableAlgorithm } from "./types.js";

/**
 * Creates an HMAC (RFC 2104) algorithm from a cryptographic hash algorithm
 * and a raw key, as a {@link DigestAlgorithm} usable with
 * `DigestTransformStream`, `verify()`, and `digestStream()` unchanged.
 * The resulting algorithm's `name` is `hmac-<algorithm name>` (for example
 * `"hmac-sha256"`) and its `byteLength` matches the underlying hash.
 *
 * Only raw key bytes are accepted, not `CryptoKey`: this is a pure
 * TypeScript implementation and needs the key material, which a
 * non-extractable `CryptoKey` cannot provide. An empty (0-byte) key is
 * legal and processed as usual. Key management is out of scope; compare
 * MACs with `timingSafeEqual` or `VerifyTransformStream` rather than a
 * hand-written early-return comparison.
 *
 * The key is defensively copied at call time, so later mutation or zeroing
 * of the caller's buffer does not affect the MAC. The derived inner/outer
 * pads are equivalent to the key and are retained for the lifetime of the
 * returned algorithm object; temporary buffers are zeroed on a
 * best-effort basis, but erasure of key material from memory is not
 * guaranteed (garbage collection and JIT copies are outside this package's
 * control).
 *
 * The returned algorithm has no `blockLength`, so nesting `hmac()` inside
 * `hmac()` is a type error by design; bypassing the type check is rejected
 * at runtime.
 *
 * @throws {TypeError} If `algorithm` is not an object with a string `name`,
 * a function `create`, and numeric `blockLength` / `byteLength`, or if
 * `key` is not an `AllowSharedBufferSource`.
 * @throws {RangeError} If `blockLength` / `byteLength` are not positive
 * safe integers, or `byteLength` exceeds `blockLength`.
 */
export function hmac(algorithm: HmacCapableAlgorithm, key: AllowSharedBufferSource): DigestAlgorithm {
  if (typeof algorithm !== "object" || algorithm === null) {
    throw new TypeError("Expected algorithm to be an object");
  }
  const name: unknown = algorithm.name;
  if (typeof name !== "string") {
    throw new TypeError("Expected algorithm.name to be a string");
  }
  const create: unknown = (algorithm as Record<string, unknown>).create;
  if (typeof create !== "function") {
    throw new TypeError("Expected algorithm.create to be a function");
  }
  const blockLength: unknown = algorithm.blockLength;
  if (typeof blockLength !== "number") {
    throw new TypeError("Expected algorithm.blockLength to be a number");
  }
  const byteLength: unknown = algorithm.byteLength;
  if (typeof byteLength !== "number") {
    throw new TypeError("Expected algorithm.byteLength to be a number");
  }
  if (!Number.isSafeInteger(blockLength) || blockLength <= 0) {
    throw new RangeError("Expected algorithm.blockLength to be a positive safe integer");
  }
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0) {
    throw new RangeError("Expected algorithm.byteLength to be a positive safe integer");
  }
  if (byteLength > blockLength) {
    throw new RangeError("Expected algorithm.byteLength not to exceed algorithm.blockLength");
  }

  // Explicit defensive copy: `toUint8Array()` alone returns ordinary
  // `Uint8Array` inputs as a shared view, so caller-side mutation or
  // zeroing after this call would otherwise change the key (TOCTOU).
  const keyCopy = new Uint8Array(toUint8Array(key));
  // Derive the inner/outer pads once. Allocation is proportional to
  // `blockLength`; a custom algorithm declaring an enormous block length
  // is responsible for the resulting allocation.
  const paddedKey = new Uint8Array(blockLength);
  let hashedKey: Uint8Array | undefined;
  try {
    if (keyCopy.byteLength > blockLength) {
      const keyHasher = algorithm.create();
      keyHasher.update(keyCopy);
      hashedKey = keyHasher.digest();
      paddedKey.set(hashedKey);
    }
    else {
      paddedKey.set(keyCopy);
    }
  }
  finally {
    keyCopy.fill(0);
    hashedKey?.fill(0);
  }
  const ipad = new Uint8Array(blockLength);
  const opad = new Uint8Array(blockLength);
  try {
    for (let i = 0; i < blockLength; i += 1) {
      ipad[i] = paddedKey[i]! ^ 0x36;
      opad[i] = paddedKey[i]! ^ 0x5c;
    }
  }
  finally {
    paddedKey.fill(0);
  }

  return {
    name: `hmac-${name}`,
    byteLength,
    create(): DigestHasher {
      const inner = algorithm.create();
      inner.update(ipad);
      return {
        update(chunk: Uint8Array): void {
          inner.update(chunk);
        },
        digest(): Uint8Array {
          const innerDigest = inner.digest();
          try {
            const outer = algorithm.create();
            outer.update(opad);
            outer.update(innerDigest);
            return outer.digest();
          }
          finally {
            innerDigest.fill(0);
          }
        },
      };
    },
  };
}
