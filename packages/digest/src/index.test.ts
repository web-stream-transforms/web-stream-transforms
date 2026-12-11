import { describe, expect, it } from "vitest";
import {
  DigestMismatchError,
  DigestTransformStream,
  VerifyTransformStream,
  adler32,
  crc32,
  crc32c,
  digest,
  digestStream,
  hmac,
  sha256,
  sha384,
  sha512,
  timingSafeEqual,
  verify,
} from "./index.js";
import { adler32 as subAdler32, digest as subAdler32Digest } from "./algorithms/adler32.js";
import { crc32 as subCrc32, digest as subCrc32Digest } from "./algorithms/crc32.js";
import { crc32c as subCrc32c, digest as subCrc32cDigest } from "./algorithms/crc32c.js";
import { digest as subSha256Digest, sha256 as subSha256 } from "./algorithms/sha256.js";
import { digest as subSha384Digest, sha384 as subSha384 } from "./algorithms/sha384.js";
import { digest as subSha512Digest, sha512 as subSha512 } from "./algorithms/sha512.js";
import { hmac as subHmac } from "./hmac.js";
import {
  DigestMismatchError as SubDigestMismatchError,
  VerifyTransformStream as SubVerifyTransformStream,
  timingSafeEqual as subTimingSafeEqual,
  verify as subVerify,
} from "./verify.js";

describe("@web-stream-transforms/digest index exports", () => {
  it("re-exports the stream class, shorthand, and algorithm factories", () => {
    expect(DigestTransformStream).toBeTypeOf("function");
    expect(digest(sha256())).toBeInstanceOf(DigestTransformStream);
    expect(sha256().name).toBe(subSha256().name);
    expect(sha384().name).toBe(subSha384().name);
    expect(sha512().name).toBe(subSha512().name);
    expect(crc32().name).toBe(subCrc32().name);
    expect(crc32c().name).toBe(subCrc32c().name);
    expect(adler32().name).toBe(subAdler32().name);
    expect(subSha256Digest()).toBeInstanceOf(DigestTransformStream);
    expect(subSha384Digest()).toBeInstanceOf(DigestTransformStream);
    expect(subSha512Digest()).toBeInstanceOf(DigestTransformStream);
    expect(subCrc32Digest()).toBeInstanceOf(DigestTransformStream);
    expect(subCrc32cDigest()).toBeInstanceOf(DigestTransformStream);
    expect(subAdler32Digest()).toBeInstanceOf(DigestTransformStream);
  });

  it("re-exports hmac, verify, timingSafeEqual, and digestStream", () => {
    expect(hmac).toBe(subHmac);
    expect(verify).toBe(subVerify);
    expect(VerifyTransformStream).toBe(SubVerifyTransformStream);
    expect(DigestMismatchError).toBe(SubDigestMismatchError);
    expect(timingSafeEqual).toBe(subTimingSafeEqual);
    expect(digestStream).toBeTypeOf("function");
    expect(hmac(sha256(), new Uint8Array([1])).name).toBe("hmac-sha256");
  });
});
