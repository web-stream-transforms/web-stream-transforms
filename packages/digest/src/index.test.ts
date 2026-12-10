import { describe, expect, it } from "vitest";
import { DigestTransformStream, crc32, crc32c, digest, sha256 } from "./index.js";
import { crc32 as subCrc32, digest as subCrc32Digest } from "./algorithms/crc32.js";
import { crc32c as subCrc32c, digest as subCrc32cDigest } from "./algorithms/crc32c.js";
import { digest as subSha256Digest, sha256 as subSha256 } from "./algorithms/sha256.js";

describe("@web-stream-transforms/digest index exports", () => {
  it("re-exports the stream class, shorthand, and algorithm factories", () => {
    expect(DigestTransformStream).toBeTypeOf("function");
    expect(digest(sha256())).toBeInstanceOf(DigestTransformStream);
    expect(sha256().name).toBe(subSha256().name);
    expect(crc32().name).toBe(subCrc32().name);
    expect(crc32c().name).toBe(subCrc32c().name);
    expect(subSha256Digest()).toBeInstanceOf(DigestTransformStream);
    expect(subCrc32Digest()).toBeInstanceOf(DigestTransformStream);
    expect(subCrc32cDigest()).toBeInstanceOf(DigestTransformStream);
  });
});
