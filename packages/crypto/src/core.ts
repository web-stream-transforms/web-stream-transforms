import type { TransformStreamOptions } from "./types.js";
import { toUint8Array } from "./utils.js";

/** Options shared by the encrypting and decrypting streams (internal). */
interface CryptoOptions
  extends TransformStreamOptions<AllowSharedBufferSource, Uint8Array> {
  /**
   * Ciphertext segment size in bytes. The plaintext capacity of a segment is
   * 16 bytes smaller (the AES-GCM tag), and the first segment holds a further
   * header's worth less. Must match between encryption and decryption.
   * Defaults to 64 KiB; the maximum is 16 MiB.
   */
  ciphertextSegmentSize?: number
  /**
   * Additional data mixed into the HKDF `info` when deriving the per-stream
   * key (this is not AES-GCM AAD, which is always empty in this format).
   * It is not stored in the ciphertext, so decryption must be given the same
   * value. Omitting it and passing an empty byte string are equivalent.
   */
  additionalData?: AllowSharedBufferSource
  /**
   * Derived key length in bits. With a raw key, defaults to the raw key
   * length (16 bytes → 128, 32 bytes → 256) and must not exceed it. With an
   * HKDF `CryptoKey`, whose length is not visible, defaults to 256; pass
   * `128` explicitly for a 128-bit key.
   */
  keyLength?: 128 | 256
}

/** Options for {@link EncryptTransformStream}. */
export interface EncryptTransformStreamOptions
  extends TransformStreamOptions<AllowSharedBufferSource, Uint8Array> {
  /**
   * Ciphertext segment size in bytes. The plaintext capacity of a segment is
   * 16 bytes smaller (the AES-GCM tag), and the first segment holds a further
   * header's worth less. Must match between encryption and decryption.
   * Defaults to 64 KiB; the maximum is 16 MiB.
   */
  ciphertextSegmentSize?: number
  /**
   * Additional data mixed into the HKDF `info` when deriving the per-stream
   * key (this is not AES-GCM AAD, which is always empty in this format).
   * It is not stored in the ciphertext, so decryption must be given the same
   * value. Omitting it and passing an empty byte string are equivalent.
   */
  additionalData?: AllowSharedBufferSource
  /**
   * Derived key length in bits. With a raw key, defaults to the raw key
   * length (16 bytes → 128, 32 bytes → 256) and must not exceed it. With an
   * HKDF `CryptoKey`, whose length is not visible, defaults to 256; pass
   * `128` explicitly for a 128-bit key.
   */
  keyLength?: 128 | 256
}

/** Options for {@link DecryptTransformStream}. */
export interface DecryptTransformStreamOptions
  extends TransformStreamOptions<AllowSharedBufferSource, Uint8Array> {
  /**
   * Ciphertext segment size in bytes. The plaintext capacity of a segment is
   * 16 bytes smaller (the AES-GCM tag), and the first segment holds a further
   * header's worth less. Must match between encryption and decryption.
   * Defaults to 64 KiB; the maximum is 16 MiB.
   */
  ciphertextSegmentSize?: number
  /**
   * Additional data mixed into the HKDF `info` when deriving the per-stream
   * key (this is not AES-GCM AAD, which is always empty in this format).
   * It is not stored in the ciphertext, so decryption must be given the same
   * value. Omitting it and passing an empty byte string are equivalent.
   */
  additionalData?: AllowSharedBufferSource
  /**
   * Derived key length in bits. With a raw key, defaults to the raw key
   * length (16 bytes → 128, 32 bytes → 256) and must not exceed it. With an
   * HKDF `CryptoKey`, whose length is not visible, defaults to 256; pass
   * `128` explicitly for a 128-bit key.
   */
  keyLength?: 128 | 256
}

/**
 * Error thrown when decryption fails for any reason: tampering, truncation,
 * a wrong key, mismatched `additionalData`, or a mismatched
 * `ciphertextSegmentSize` are deliberately not distinguished, because they
 * are cryptographically indistinguishable and distinguishing them would only
 * give an attacker an oracle. The message is fixed and no `cause` is
 * attached.
 */
export class DecryptError extends Error {
  override readonly name = "DecryptError";

  constructor() {
    super("Decryption failed: the ciphertext is corrupt, truncated, or was not produced with this key and options");
  }
}

const TAG_LENGTH = 16;
const NONCE_PREFIX_LENGTH = 7;
const DEFAULT_SEGMENT_SIZE = 64 * 1024;
const MAX_SEGMENT_SIZE = 16 * 1024 * 1024;
const MAX_SEGMENT_INDEX = 0xff_ff_ff_ff;

interface ResolvedConfig {
  crypto: Crypto
  segmentSize: number
  derivedKeySize: number
  keyLength: 128 | 256
  additionalData: Uint8Array<ArrayBuffer>
  rawKey: Uint8Array<ArrayBuffer> | undefined
  hkdfKey: CryptoKey | undefined
}

/** Internal test hooks; not part of the public API. */
export interface InternalHooks {
  randomBytes?: (length: number) => Uint8Array
  initialSegmentIndex?: number
}

function assertOptionsObject(options: unknown): void {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
}

function isCryptoKeyLike(value: unknown): value is CryptoKey {
  return typeof value === "object" && value !== null && !ArrayBuffer.isView(value)
    && "type" in value && "algorithm" in value && "usages" in value;
}

function resolveConfig(
  key: CryptoKey | AllowSharedBufferSource,
  options: CryptoOptions | undefined,
): ResolvedConfig {
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  if (cryptoObject == null || cryptoObject.subtle == null
    || typeof cryptoObject.getRandomValues !== "function") {
    throw new TypeError(
      "Web Crypto (globalThis.crypto.subtle and crypto.getRandomValues) is required; "
      + "in browsers this needs a secure context (HTTPS or localhost)",
    );
  }
  if (options !== undefined) {
    assertOptionsObject(options);
  }
  const opts = options ?? {};
  // Snapshot every option exactly once, synchronously, so later mutation of
  // the options object, the key buffer, or the additionalData buffer cannot
  // affect this stream.
  const segmentSizeOption = opts.ciphertextSegmentSize;
  const additionalDataOption = opts.additionalData;
  const keyLengthOption = opts.keyLength;

  if (keyLengthOption !== undefined && typeof keyLengthOption !== "number") {
    throw new TypeError("keyLength must be a number");
  }
  if (keyLengthOption !== undefined && keyLengthOption !== 128 && keyLengthOption !== 256) {
    throw new RangeError("keyLength must be 128 or 256");
  }
  if (segmentSizeOption !== undefined && typeof segmentSizeOption !== "number") {
    throw new TypeError("ciphertextSegmentSize must be a number");
  }
  const additionalData = additionalDataOption === undefined
    ? new Uint8Array(0)
    : toUint8Array(additionalDataOption).slice();

  let rawKey: Uint8Array<ArrayBuffer> | undefined;
  let hkdfKey: CryptoKey | undefined;
  let keyLength: 128 | 256;
  if (isCryptoKeyLike(key)) {
    const algorithmName = (key.algorithm as { name?: unknown } | undefined)?.name;
    const usages = key.usages as unknown;
    if (key.type !== "secret" || algorithmName !== "HKDF"
      || !Array.isArray(usages) || !usages.includes("deriveKey")) {
      throw new TypeError(
        algorithmName === "HKDF"
          ? "key must be an HKDF CryptoKey of type \"secret\" with the \"deriveKey\" usage"
          : `key must be a raw key (16 or 32 bytes) or an HKDF CryptoKey with the "deriveKey" usage; `
            + `received a CryptoKey for algorithm "${String(algorithmName)}". `
            + "An AES-GCM CryptoKey cannot be used because its key material cannot feed HKDF; "
            + "import raw key bytes with "
            + "crypto.subtle.importKey(\"raw\", bytes, { name: \"HKDF\" }, false, [\"deriveKey\"]) instead",
      );
    }
    hkdfKey = key;
    keyLength = keyLengthOption ?? 256;
  }
  else {
    let keyBytes: Uint8Array;
    try {
      keyBytes = toUint8Array(key);
    }
    catch {
      throw new TypeError(
        "key must be a raw key (16 or 32 bytes, as an AllowSharedBufferSource) "
        + "or an HKDF CryptoKey with the \"deriveKey\" usage",
      );
    }
    if (keyBytes.byteLength !== 16 && keyBytes.byteLength !== 32) {
      throw new RangeError(
        `raw key must be 16 or 32 bytes, got ${keyBytes.byteLength} bytes`,
      );
    }
    rawKey = keyBytes.slice();
    keyLength = keyLengthOption ?? (keyBytes.byteLength === 16 ? 128 : 256);
    if (keyLength / 8 > keyBytes.byteLength) {
      rawKey.fill(0);
      throw new RangeError("keyLength must not exceed the raw key length");
    }
  }

  const derivedKeySize = keyLength / 8;
  const segmentSize = segmentSizeOption ?? DEFAULT_SEGMENT_SIZE;
  if (!Number.isSafeInteger(segmentSize)
    || segmentSize <= derivedKeySize + 24
    || segmentSize > MAX_SEGMENT_SIZE) {
    rawKey?.fill(0);
    throw new RangeError(
      `ciphertextSegmentSize must be an integer greater than ${derivedKeySize + 24} `
      + `and at most ${MAX_SEGMENT_SIZE}, got ${segmentSize}`,
    );
  }

  return {
    crypto: cryptoObject,
    segmentSize,
    derivedKeySize,
    keyLength,
    additionalData,
    rawKey,
    hkdfKey,
  };
}

async function prepareHkdfKey(config: ResolvedConfig): Promise<CryptoKey> {
  if (config.hkdfKey !== undefined) {
    return config.hkdfKey;
  }
  const rawKey = config.rawKey!;
  // Take ownership before the async import so cancel() cannot zero the
  // buffer while importKey is still reading it.
  config.rawKey = undefined;
  try {
    return await config.crypto.subtle.importKey(
      "raw",
      rawKey,
      { name: "HKDF" },
      false,
      ["deriveKey"],
    );
  }
  finally {
    // Best-effort erasure of our copy; the caller's buffer is untouched and
    // complete erasure from memory is not guaranteed.
    rawKey.fill(0);
  }
}

async function deriveStreamKey(
  config: ResolvedConfig,
  hkdfKey: CryptoKey,
  salt: Uint8Array<ArrayBuffer>,
  usage: "encrypt" | "decrypt",
): Promise<CryptoKey> {
  try {
    return await config.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt,
        info: config.additionalData,
      },
      hkdfKey,
      { name: "AES-GCM", length: config.keyLength },
      false,
      [usage],
    );
  }
  finally {
    config.additionalData.fill(0);
    config.additionalData = new Uint8Array(0);
  }
}

function segmentNonce(
  prefix: Uint8Array,
  segmentIndex: number,
  isFinal: boolean,
): Uint8Array<ArrayBuffer> {
  const nonce = new Uint8Array(12);
  nonce.set(prefix, 0);
  new DataView(nonce.buffer).setUint32(NONCE_PREFIX_LENGTH, segmentIndex, false);
  nonce[11] = isFinal ? 1 : 0;
  return nonce;
}

type TransformerWithCancel = Transformer<AllowSharedBufferSource, Uint8Array> & {
  cancel(reason: unknown): void
};

/** Internal: builds the encrypting transformer. Not part of the public API. */
export function createEncryptTransformer(
  key: CryptoKey | AllowSharedBufferSource,
  options: EncryptTransformStreamOptions | undefined,
  hooks: InternalHooks = {},
): TransformerWithCancel {
  const config = resolveConfig(key, options);
  const headerLength = config.derivedKeySize + 8;
  const firstCapacity = config.segmentSize - headerLength - TAG_LENGTH;
  const laterCapacity = config.segmentSize - TAG_LENGTH;

  let cancelled = false;
  let streamKey: CryptoKey | undefined;
  let header: Uint8Array | undefined;
  let noncePrefix: Uint8Array | undefined;
  let buffer: Uint8Array<ArrayBuffer> | undefined = new Uint8Array(laterCapacity);
  let filled = 0;
  let held: Uint8Array<ArrayBuffer> | undefined;
  let segmentIndex = hooks.initialSegmentIndex ?? 0;
  let firstSegment = true;

  function cleanup(): void {
    buffer?.fill(0);
    buffer = undefined;
    held?.fill(0);
    held = undefined;
    header?.fill(0);
    header = undefined;
    noncePrefix?.fill(0);
    noncePrefix = undefined;
    streamKey = undefined;
    config.hkdfKey = undefined;
    config.rawKey?.fill(0);
    config.rawKey = undefined;
    config.additionalData.fill(0);
    config.additionalData = new Uint8Array(0);
  }

  async function emitSegment(
    plaintext: Uint8Array<ArrayBuffer>,
    isFinal: boolean,
    controller: TransformStreamDefaultController<Uint8Array>,
  ): Promise<void> {
    // A non-final segment at the last index would imply a segment numbered
    // 2^32, which does not fit the 32-bit nonce counter; reject it before
    // encrypting anything rather than after emitting it.
    if (segmentIndex > MAX_SEGMENT_INDEX
      || (!isFinal && segmentIndex === MAX_SEGMENT_INDEX)) {
      throw new RangeError("segment count exceeds the maximum of 2^32 segments");
    }
    const index = segmentIndex;
    segmentIndex++;
    const cipher = new Uint8Array(await config.crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: segmentNonce(noncePrefix!, index, isFinal),
        tagLength: 128,
      },
      streamKey!,
      plaintext,
    ));
    if (cancelled) {
      cipher.fill(0);
      return;
    }
    if (header !== undefined) {
      const out = new Uint8Array(header.byteLength + cipher.byteLength);
      out.set(header, 0);
      out.set(cipher, header.byteLength);
      header = undefined;
      controller.enqueue(out);
    }
    else {
      controller.enqueue(cipher);
    }
  }

  return {
    async start() {
      try {
        const hkdfKey = await prepareHkdfKey(config);
        if (cancelled) {
          cleanup();
          return;
        }
        const random = hooks.randomBytes === undefined
          ? config.crypto.getRandomValues(
              new Uint8Array(config.derivedKeySize + NONCE_PREFIX_LENGTH),
            )
          : hooks.randomBytes(config.derivedKeySize + NONCE_PREFIX_LENGTH);
        if (random.byteLength !== config.derivedKeySize + NONCE_PREFIX_LENGTH) {
          throw new RangeError("random byte source returned the wrong length");
        }
        const salt = random.slice(0, config.derivedKeySize);
        noncePrefix = random.slice(config.derivedKeySize);
        header = new Uint8Array(headerLength);
        header[0] = headerLength;
        header.set(salt, 1);
        header.set(noncePrefix, 1 + config.derivedKeySize);
        streamKey = await deriveStreamKey(config, hkdfKey, salt, "encrypt");
        config.hkdfKey = undefined;
        if (cancelled) {
          cleanup();
        }
      }
      catch (error) {
        cleanup();
        throw error;
      }
    },
    async transform(chunk, controller) {
      if (cancelled) {
        return;
      }
      try {
        const bytes = toUint8Array(chunk);
        let offset = 0;
        while (offset < bytes.byteLength) {
          if (cancelled) {
            return;
          }
          if (held !== undefined) {
            const segment = held;
            held = undefined;
            await emitSegment(segment, false, controller);
            continue;
          }
          const capacity = firstSegment ? firstCapacity : laterCapacity;
          const take = Math.min(capacity - filled, bytes.byteLength - offset);
          buffer!.set(bytes.subarray(offset, offset + take), filled);
          filled += take;
          offset += take;
          if (filled === capacity) {
            held = buffer!.slice(0, filled);
            filled = 0;
            firstSegment = false;
          }
        }
      }
      catch (error) {
        cleanup();
        throw error;
      }
    },
    async flush(controller) {
      try {
        if (cancelled) {
          return;
        }
        if (held !== undefined) {
          const segment = held;
          held = undefined;
          await emitSegment(segment, true, controller);
        }
        else {
          await emitSegment(buffer!.slice(0, filled), true, controller);
          filled = 0;
        }
      }
      finally {
        cleanup();
      }
    },
    cancel() {
      cancelled = true;
      cleanup();
    },
  };
}

/** Internal: builds the decrypting transformer. Not part of the public API. */
export function createDecryptTransformer(
  key: CryptoKey | AllowSharedBufferSource,
  options: DecryptTransformStreamOptions | undefined,
  hooks: InternalHooks = {},
): TransformerWithCancel {
  const config = resolveConfig(key, options);
  const headerLength = config.derivedKeySize + 8;
  const firstCapacity = config.segmentSize - headerLength;
  const laterCapacity = config.segmentSize;

  let cancelled = false;
  let hkdfKey: CryptoKey | undefined;
  let streamKey: CryptoKey | undefined;
  let noncePrefix: Uint8Array | undefined;
  let headerBuffer: Uint8Array<ArrayBuffer> | undefined = new Uint8Array(headerLength);
  let headerFilled = 0;
  let headerDone = false;
  let buffer: Uint8Array<ArrayBuffer> | undefined = new Uint8Array(laterCapacity);
  let filled = 0;
  let held: Uint8Array<ArrayBuffer> | undefined;
  let segmentIndex = hooks.initialSegmentIndex ?? 0;
  let firstSegment = true;
  let emittedSegments = 0;

  function cleanup(): void {
    headerBuffer?.fill(0);
    headerBuffer = undefined;
    buffer?.fill(0);
    buffer = undefined;
    held?.fill(0);
    held = undefined;
    noncePrefix?.fill(0);
    noncePrefix = undefined;
    hkdfKey = undefined;
    streamKey = undefined;
    config.hkdfKey = undefined;
    config.rawKey?.fill(0);
    config.rawKey = undefined;
    config.additionalData.fill(0);
    config.additionalData = new Uint8Array(0);
  }

  async function emitSegment(
    ciphertext: Uint8Array<ArrayBuffer>,
    isFinal: boolean,
    controller: TransformStreamDefaultController<Uint8Array>,
  ): Promise<void> {
    if (segmentIndex > MAX_SEGMENT_INDEX
      || (!isFinal && segmentIndex === MAX_SEGMENT_INDEX)) {
      throw new DecryptError();
    }
    const index = segmentIndex;
    segmentIndex++;
    emittedSegments++;
    let plaintext: Uint8Array;
    try {
      plaintext = new Uint8Array(await config.crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: segmentNonce(noncePrefix!, index, isFinal),
          tagLength: 128,
        },
        streamKey!,
        ciphertext,
      ));
    }
    catch {
      throw new DecryptError();
    }
    if (cancelled) {
      plaintext.fill(0);
      return;
    }
    if (plaintext.byteLength > 0) {
      controller.enqueue(plaintext);
    }
  }

  return {
    async start() {
      try {
        hkdfKey = await prepareHkdfKey(config);
        if (cancelled) {
          cleanup();
        }
      }
      catch (error) {
        cleanup();
        throw error;
      }
    },
    async transform(chunk, controller) {
      if (cancelled) {
        return;
      }
      try {
        const bytes = toUint8Array(chunk);
        let offset = 0;
        while (offset < bytes.byteLength) {
          if (cancelled) {
            return;
          }
          if (!headerDone) {
            const take = Math.min(headerLength - headerFilled, bytes.byteLength - offset);
            headerBuffer!.set(bytes.subarray(offset, offset + take), headerFilled);
            headerFilled += take;
            offset += take;
            if (headerFilled < headerLength) {
              break;
            }
            if (headerBuffer![0] !== headerLength) {
              throw new DecryptError();
            }
            const salt = headerBuffer!.slice(1, 1 + config.derivedKeySize);
            noncePrefix = headerBuffer!.slice(1 + config.derivedKeySize);
            streamKey = await deriveStreamKey(config, hkdfKey!, salt, "decrypt");
            hkdfKey = undefined;
            config.hkdfKey = undefined;
            headerBuffer?.fill(0);
            headerBuffer = undefined;
            if (cancelled) {
              cleanup();
              return;
            }
            headerDone = true;
            continue;
          }
          if (held !== undefined) {
            const segment = held;
            held = undefined;
            await emitSegment(segment, false, controller);
            continue;
          }
          const capacity = firstSegment ? firstCapacity : laterCapacity;
          const take = Math.min(capacity - filled, bytes.byteLength - offset);
          buffer!.set(bytes.subarray(offset, offset + take), filled);
          filled += take;
          offset += take;
          if (filled === capacity) {
            held = buffer!.slice(0, filled);
            filled = 0;
            firstSegment = false;
          }
        }
      }
      catch (error) {
        cleanup();
        throw error;
      }
    },
    async flush(controller) {
      try {
        if (cancelled) {
          return;
        }
        if (!headerDone) {
          throw new DecryptError();
        }
        if (held !== undefined) {
          const segment = held;
          held = undefined;
          await emitSegment(segment, true, controller);
          return;
        }
        if (filled < TAG_LENGTH || (emittedSegments > 0 && filled === TAG_LENGTH)) {
          throw new DecryptError();
        }
        await emitSegment(buffer!.slice(0, filled), true, controller);
        filled = 0;
      }
      finally {
        cleanup();
      }
    },
    cancel() {
      cancelled = true;
      cleanup();
    },
  };
}

/**
 * Snapshots the queuing strategies once and validates them before the real
 * stream is constructed, so that an invalid strategy cannot leak the key
 * copy already taken by the transformer factory: on failure the transformer
 * is cancelled (zeroing its copies) and the original error rethrown.
 */
function streamArgs(
  transformer: TransformerWithCancel,
  options: CryptoOptions | undefined,
): [
  TransformerWithCancel,
  QueuingStrategy<AllowSharedBufferSource> | undefined,
  QueuingStrategy<Uint8Array> | undefined,
] {
  const writableStrategy = options?.writableStrategy;
  const readableStrategy = options?.readableStrategy;
  try {
    new TransformStream(undefined, writableStrategy, readableStrategy);
  }
  catch (error) {
    transformer.cancel(error);
    throw error;
  }
  return [transformer, writableStrategy, readableStrategy];
}

/**
 * `TransformStream` that encrypts a byte stream with streaming authenticated
 * encryption (AES-GCM over HKDF-SHA-256, in the Tink AES-GCM-HKDF streaming
 * AEAD wire format). Each segment is authenticated separately, so decryption
 * can release verified plaintext segment by segment without holding the whole
 * message in memory — unlike one-shot `crypto.subtle.encrypt()`.
 *
 * The last segment's ciphertext is held back until the next input byte or
 * the end of the input decides whether it is final, so output lags input by
 * up to one segment. Internal buffering is bounded by a small multiple of
 * `ciphertextSegmentSize`, but the output queue is not bounded: a single huge
 * input chunk is split and enqueued segment by segment within one
 * `transform()` call, so feed large data in reasonably sized chunks.
 */
export class EncryptTransformStream
  extends TransformStream<AllowSharedBufferSource, Uint8Array> {
  /**
   * Creates an encrypting transform stream.
   * @param key Raw key bytes (16 or 32 bytes) or an HKDF `CryptoKey` with
   * the `"deriveKey"` usage. An AES-GCM `CryptoKey` cannot be used. The key
   * bytes and `options.additionalData` are copied synchronously, so the
   * caller may reuse or zero its buffers immediately after construction.
   * @param options Optional segment size, additional data, derived key
   * length, and queuing strategies.
   */
  constructor(
    key: CryptoKey | AllowSharedBufferSource,
    options?: EncryptTransformStreamOptions,
  ) {
    super(...streamArgs(createEncryptTransformer(key, options), options));
  }
}

/**
 * `TransformStream` that decrypts a byte stream produced by
 * {@link EncryptTransformStream} (or any Tink AES-GCM-HKDF streaming AEAD
 * implementation with matching parameters).
 *
 * Only plaintext from segments whose authentication tag verified is emitted.
 * However, plaintext emitted earlier cannot be taken back when a later
 * segment turns out to be corrupt or truncated: the authenticity of the
 * whole stream is established only when it closes normally. Write decrypted
 * output to a temporary location and commit it only after normal close, and
 * do not cause irreversible side effects with plaintext that arrived before
 * that point.
 *
 * Every decryption failure — tampering, truncation, a wrong key, or
 * mismatched options — errors the stream with a {@link DecryptError};
 * the causes are deliberately not distinguished.
 */
export class DecryptTransformStream
  extends TransformStream<AllowSharedBufferSource, Uint8Array> {
  /**
   * Creates a decrypting transform stream.
   * @param key Raw key bytes (16 or 32 bytes) or an HKDF `CryptoKey` with
   * the `"deriveKey"` usage, matching the key used for encryption. The key
   * bytes and `options.additionalData` are copied synchronously.
   * @param options Optional segment size, additional data, derived key
   * length, and queuing strategies. `ciphertextSegmentSize` and
   * `additionalData` must match the values used for encryption.
   */
  constructor(
    key: CryptoKey | AllowSharedBufferSource,
    options?: DecryptTransformStreamOptions,
  ) {
    super(...streamArgs(createDecryptTransformer(key, options), options));
  }
}

/** Shorthand factory for {@link EncryptTransformStream}. */
export function encrypt(
  key: CryptoKey | AllowSharedBufferSource,
  options?: EncryptTransformStreamOptions,
): EncryptTransformStream {
  return new EncryptTransformStream(key, options);
}

/** Shorthand factory for {@link DecryptTransformStream}. */
export function decrypt(
  key: CryptoKey | AllowSharedBufferSource,
  options?: DecryptTransformStreamOptions,
): DecryptTransformStream {
  return new DecryptTransformStream(key, options);
}
