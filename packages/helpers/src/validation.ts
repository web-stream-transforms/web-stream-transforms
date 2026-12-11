/**
 * Internal argument validation shared by the generic transforms.
 * Not part of the public API.
 */

/** Throws a `TypeError` unless `options` is a non-null, non-array object. */
export function assertOptionsObject(options: unknown): void {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
}

/**
 * Validates a positive safe integer argument: a non-number value is a
 * `TypeError`, while a number outside the positive safe integer range
 * (including `NaN` and infinities) is a `RangeError`.
 */
export function assertPositiveSafeInteger(name: string, value: unknown): void {
  if (typeof value !== "number") {
    throw new TypeError(`${name} must be a number`);
  }
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
}

interface KeySelectorOptions<Chunk, Key> {
  keySelector?: ((chunk: Chunk, index: number) => Key | PromiseLike<Key>) | undefined
}

/**
 * Resolves the `(options?)` / `(keySelector, options?)` argument pair used by
 * the key-based transforms. The key selector may be given either as the first
 * argument or as `options.keySelector`, but not both.
 */
export function resolveKeySelectorArgs<Chunk, Key, Options extends KeySelectorOptions<Chunk, Key>>(
  keySelectorOrOptions: ((chunk: Chunk, index: number) => Key | PromiseLike<Key>) | Options | undefined,
  maybeOptions: Omit<Options, "keySelector"> | undefined,
): {
  keySelector: ((chunk: Chunk, index: number) => Key | PromiseLike<Key>) | undefined
  options: Options
} {
  if (typeof keySelectorOrOptions === "function") {
    if (maybeOptions !== undefined) {
      assertOptionsObject(maybeOptions);
    }
    const options = (maybeOptions ?? {}) as Options;
    if (options.keySelector !== undefined) {
      throw new TypeError("keySelector must not be specified both as an argument and in options");
    }
    return { keySelector: keySelectorOrOptions, options };
  }
  if (keySelectorOrOptions !== undefined && typeof keySelectorOrOptions !== "object") {
    throw new TypeError("keySelector must be a function");
  }
  if (maybeOptions !== undefined) {
    throw new TypeError(
      keySelectorOrOptions === undefined
        ? "keySelector must be a function when options are given as the second argument"
        : "options must not be specified both as the first and second argument",
    );
  }
  const options = (keySelectorOrOptions === undefined ? {} : keySelectorOrOptions) as Options;
  assertOptionsObject(options);
  const keySelector = options.keySelector;
  if (keySelector !== undefined && typeof keySelector !== "function") {
    throw new TypeError("keySelector must be a function");
  }
  return { keySelector, options };
}

/** Structural `ReadableStream` check: cross-realm streams (another `vm`
 * context or iframe) are accepted, so this deliberately avoids
 * `instanceof ReadableStream`. A throwing getter is treated as a malformed
 * source and normalized to `TypeError`. `label` names the argument in
 * error messages (for example `source` or `sources[1]`).
 */
export function assertReadableStreamSource(source: unknown, label: string): void {
  let getReader: unknown;
  let locked: unknown;
  try {
    if (typeof source === "object" && source !== null) {
      getReader = (source as { getReader?: unknown }).getReader;
      locked = (source as { locked?: unknown }).locked;
    }
  }
  catch {
    throw new TypeError(`${label} must be a ReadableStream`);
  }
  if (typeof getReader !== "function") {
    throw new TypeError(`${label} must be a ReadableStream`);
  }
  if (locked === true) {
    throw new TypeError(`${label} must not be locked`);
  }
}

/** SameValueZero equality, matching `Set` key comparison. */
export function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || (a !== a && b !== b);
}
