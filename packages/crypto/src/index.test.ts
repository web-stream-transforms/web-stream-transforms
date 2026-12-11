import { describe, expect, it } from "vitest";

import {
  DecryptError,
  DecryptTransformStream,
  EncryptTransformStream,
  decrypt,
  encrypt,
} from "./index.js";

describe("@web-stream-transforms/crypto index exports", () => {
  it("re-exports the stream classes, shorthands, and DecryptError", () => {
    const key = new Uint8Array(16);
    expect(encrypt(key)).toBeInstanceOf(EncryptTransformStream);
    expect(decrypt(key)).toBeInstanceOf(DecryptTransformStream);
    expect(new DecryptError()).toBeInstanceOf(Error);
  });
});

describe("public surface", () => {
  it("does not leak internal test hooks", async () => {
    const module = await import("./index.js");
    expect(Object.keys(module).sort()).toEqual([
      "DecryptError",
      "DecryptTransformStream",
      "EncryptTransformStream",
      "decrypt",
      "encrypt",
    ]);
  });
});
