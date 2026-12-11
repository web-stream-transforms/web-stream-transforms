import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const rootDir = resolve(import.meta.dirname, "..");
const npmExecPath = process.env.npm_execpath;
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const tscScript = resolve(rootDir, "node_modules", "typescript", "bin", "tsc");

const packages = [
  "helpers",
  "base-n",
  "digest",
  "crypto",
];

function runNpm(args: string[], cwd: string, cacheDir: string): string {
  const env = { ...process.env, npm_config_cache: cacheDir };
  if (npmExecPath) {
    return execFileSync(process.execPath, [npmExecPath, ...args], {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  return execFileSync(npmCmd, args, {
    cwd,
    env,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function runNode(args: string[], cwd: string): string {
  return execFileSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const tempRoot = mkdtempSync(join(tmpdir(), "web-stream-transforms-smoke-"));
const packDir = join(tempRoot, "tarballs");
const cacheDir = join(tempRoot, "npm-cache");
const consumerDir = join(tempRoot, "consumer");

try {
  mkdirSync(packDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(consumerDir, { recursive: true });

  console.log(`1. Packing all ${packages.length} workspace packages...`);
  const tarballs: string[] = [];
  for (const pkg of packages) {
    const pkgDir = join(rootDir, "packages", pkg);
    const out = runNpm(["pack", "--silent", "--pack-destination", packDir], pkgDir, cacheDir).trim();
    const tgzName = out.split(/\r?\n/).pop()!.trim();
    tarballs.push(join(packDir, tgzName));
  }

  console.log("2. Installing packed tarballs into isolated consumer directory...");
  writeFileSync(
    join(consumerDir, "package.json"),
    JSON.stringify({ name: "smoke-consumer", private: true, type: "module" }, null, 2),
  );
  runNpm(["install", "--offline", "--no-audit", "--no-fund", ...tarballs], consumerDir, cacheDir);

  for (const pkg of packages) {
    const installedDir = join(consumerDir, "node_modules", "@web-stream-transforms", pkg);
    for (const file of ["README.md", "LICENSE", "CHANGELOG.md"]) {
      if (!existsSync(join(installedDir, file))) {
        throw new Error(`Missing ${file} in packed @web-stream-transforms/${pkg}`);
      }
    }
  }

  // Export condition order matters: resolvers pick the first matching
  // condition, so a leading "default" would shadow "types" and break type
  // resolution for consumers. The tsc check below cannot catch that (it falls
  // back to the .d.ts sitting next to the resolved .js), so assert the order
  // in the installed package.json of every packed package explicitly.
  for (const pkg of packages) {
    const manifestPath = join(consumerDir, "node_modules", "@web-stream-transforms", pkg, "package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      exports?: Record<string, Record<string, string> | string>
    };
    for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
      if (typeof target === "string") {
        continue;
      }
      const conditions = Object.keys(target);
      const typesIndex = conditions.indexOf("types");
      const defaultIndex = conditions.indexOf("default");
      if (typesIndex === -1 || (defaultIndex !== -1 && defaultIndex < typesIndex)) {
        throw new Error(
          `Invalid exports condition order in @web-stream-transforms/${pkg} "${subpath}": `
          + `${conditions.join(" -> ")} (expected "types" before "default")`,
        );
      }
    }
  }

  console.log("3. Running ESM import & end-to-end runtime smoke test...");
  writeFileSync(
    join(consumerDir, "smoke.mjs"),
    `import assert from "node:assert/strict";
import {
  ChunkTransformStream,
  DistinctUntilChangedTransformStream,
  DropTransformStream,
  DropWhileTransformStream,
  FilterTransformStream,
  FlatMapTransformStream,
  MapTransformStream,
  PartitionStream,
  ScanTransformStream,
  SlidingWindowTransformStream,
  TakeTransformStream,
  TakeWhileTransformStream,
  TapTransformStream,
  UniqueTransformStream,
  concat,
  distinctUntilChanged,
  every,
  find,
  forEach,
  partition,
  reduce,
  slidingWindow,
  some,
  toArray,
  unique,
  zip,
} from "@web-stream-transforms/helpers";
import {
  BinaryChunkTransformStream,
  BinaryDropTransformStream,
  BinarySplitTransformStream,
  BinaryTakeTransformStream,
} from "@web-stream-transforms/helpers/binary";
import {
  TextJoinTransformStream,
  TextLineTransformStream,
  TextSplitTransformStream,
} from "@web-stream-transforms/helpers/text";
import {
  BaseNDecoderStream,
  BaseNEncoderStream,
  base32,
  base58,
  base64,
  base85,
  decode,
  encode,
  hex,
} from "@web-stream-transforms/base-n";
import { hex as subHex } from "@web-stream-transforms/base-n/hex";
import { base32 as subBase32 } from "@web-stream-transforms/base-n/base32";
import { base58 as subBase58 } from "@web-stream-transforms/base-n/base58";
import { base64 as subBase64, decode as subBase64Decode, encode as subBase64Encode } from "@web-stream-transforms/base-n/base64";
import { base85 as subBase85 } from "@web-stream-transforms/base-n/base85";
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
} from "@web-stream-transforms/digest";
import { sha256 as subSha256, digest as subSha256Digest } from "@web-stream-transforms/digest/sha256";
import { sha384 as subSha384, digest as subSha384Digest } from "@web-stream-transforms/digest/sha384";
import { sha512 as subSha512, digest as subSha512Digest } from "@web-stream-transforms/digest/sha512";
import { crc32 as subCrc32 } from "@web-stream-transforms/digest/crc32";
import { crc32c as subCrc32c, digest as subCrc32cDigest } from "@web-stream-transforms/digest/crc32c";
import { adler32 as subAdler32, digest as subAdler32Digest } from "@web-stream-transforms/digest/adler32";
import { hmac as subHmac } from "@web-stream-transforms/digest/hmac";
import {
  DigestMismatchError as SubDigestMismatchError,
  VerifyTransformStream as SubVerifyTransformStream,
  timingSafeEqual as subTimingSafeEqual,
  verify as subVerify,
} from "@web-stream-transforms/digest/verify";
import {
  DecryptError,
  DecryptTransformStream,
  EncryptTransformStream,
  decrypt,
  encrypt,
} from "@web-stream-transforms/crypto";

assert.equal(subSha256().name, sha256().name);
assert.equal(subSha384().name, sha384().name);
assert.equal(subSha512().name, sha512().name);
assert.equal(subCrc32().name, crc32().name);
assert.equal(subCrc32c().name, crc32c().name);
assert.equal(subAdler32().name, adler32().name);
assert.equal(subHmac, hmac);
assert.equal(subVerify, verify);
assert.equal(SubVerifyTransformStream, VerifyTransformStream);
assert.equal(SubDigestMismatchError, DigestMismatchError);
assert.equal(subTimingSafeEqual, timingSafeEqual);
assert.equal(subHex().name, hex().name);
assert.equal(subBase32().name, base32().name);
assert.equal(subBase58().name, base58().name);
assert.equal(subBase64().name, base64().name);
assert.equal(subBase85().name, base85().name);

const from = (items) => new ReadableStream({
  start(controller) {
    for (const item of items) {
      controller.enqueue(item);
    }
    controller.close();
  },
});

const helperOut = await Array.fromAsync(
  from([-1, 0, 1, 2, 3, 4])
    .pipeThrough(new FilterTransformStream(v => v > 0))
    .pipeThrough(new DropTransformStream(1))
    .pipeThrough(new DropWhileTransformStream(v => v < 2))
    .pipeThrough(new TapTransformStream(() => {}))
    .pipeThrough(new MapTransformStream(v => v * 10))
    .pipeThrough(new ScanTransformStream((acc, v) => acc + v, 0))
    .pipeThrough(new FlatMapTransformStream(v => [v, v + 1]))
    .pipeThrough(new TakeWhileTransformStream(v => v < 100))
    .pipeThrough(new TakeTransformStream(4))
    .pipeThrough(new ChunkTransformStream(2)),
);
assert.deepEqual(helperOut, [[20, 21], [50, 51]]);

const [evens, odds] = partition(from([1, 2, 3, 4, 5, 6]), v => v % 2 === 0);
assert.deepEqual(await Array.fromAsync(evens), [2, 4, 6]);
assert.deepEqual(await Array.fromAsync(odds), [1, 3, 5]);
const partitionStream = new PartitionStream(v => v > 0, { maxBufferedChunks: 4 });
const partitionWriter = partitionStream.writable.getWriter();
await partitionWriter.write(1);
await partitionWriter.write(-1);
await partitionWriter.close();
assert.deepEqual(await Array.fromAsync(partitionStream.matched), [1]);
assert.deepEqual(await Array.fromAsync(partitionStream.unmatched), [-1]);

assert.deepEqual(
  await Array.fromAsync(from([1, 2, 1, 3, 2]).pipeThrough(unique())),
  [1, 2, 3],
);
assert.deepEqual(
  await Array.fromAsync(from(["a", "bb", "c", "dd"]).pipeThrough(new UniqueTransformStream(v => v.length))),
  ["a", "bb"],
);
assert.deepEqual(
  await Array.fromAsync(from([1, 1, 2, 2, 1]).pipeThrough(distinctUntilChanged())),
  [1, 2, 1],
);
assert.deepEqual(
  await Array.fromAsync(from([1, 1, 2]).pipeThrough(new DistinctUntilChangedTransformStream())),
  [1, 2],
);
assert.deepEqual(
  await Array.fromAsync(from([1, 2, 3, 4]).pipeThrough(slidingWindow(3))),
  [[1, 2, 3], [2, 3, 4]],
);
assert.deepEqual(
  await Array.fromAsync(from([1, 2, 3, 4, 5, 6]).pipeThrough(new SlidingWindowTransformStream(2, { step: 3 }))),
  [[1, 2], [4, 5]],
);

assert.deepEqual(await toArray(from([1, 2, 3])), [1, 2, 3]);
assert.deepEqual(await toArray(from([1, 2]), { maxItems: 2 }), [1, 2]);
const terminalSeen = [];
await forEach(from([1, 2]), (v, i) => {
  terminalSeen.push([v, i]);
});
assert.deepEqual(terminalSeen, [[1, 0], [2, 1]]);
assert.equal(await reduce(from([1, 2, 3]), (acc, v) => acc + v, 0), 6);
assert.equal(await some(from([1, 2, 3]), v => v === 2), true);
assert.equal(await every(from([1, 2, 3]), v => v > 0), true);
assert.equal(await find(from(["a", "bb"]), v => v.length === 2), "bb");

assert.deepEqual(
  await Array.fromAsync(zip([from([1, 2, 3]), from(["a", "b"])])),
  [[1, "a"], [2, "b"]],
);
assert.deepEqual(
  await Array.fromAsync(concat([from([1, 2]), from([]), from([3])])),
  [1, 2, 3],
);

const binaryOut = await Array.fromAsync(
  from([new Uint8Array([0, 1, 2, 10, 3, 4, 10, 99])])
    .pipeThrough(new BinaryDropTransformStream(1))
    .pipeThrough(new BinaryTakeTransformStream(6))
    .pipeThrough(new BinaryChunkTransformStream(2))
    .pipeThrough(new BinarySplitTransformStream(new Uint8Array([10]))),
);
assert.deepEqual(binaryOut, [new Uint8Array([1, 2]), new Uint8Array([3, 4])]);

// Verify Node.js Buffer mutation does not leak through shared Buffer.prototype.slice() views
const bufDelim = Buffer.from(",");
const bufSplit = new BinarySplitTransformStream(bufDelim);
bufDelim[0] = 0x3b;
const bufSplitOut = await Array.fromAsync(from([Buffer.from("a,b;c")]).pipeThrough(bufSplit));
assert.deepEqual(bufSplitOut.map(b => new TextDecoder().decode(b)), ["a", "b;c"]);

const bufIn = Buffer.from("abcd");
const bufChunk = new BinaryChunkTransformStream(2);
const bufWriter = bufChunk.writable.getWriter();
const bufReader = bufChunk.readable.getReader();
const bufWrite = bufWriter.write(bufIn);
const bufFirst = await bufReader.read();
await bufWrite;
bufIn.fill(0x78);
const bufSecond = await bufReader.read();
assert.deepEqual(bufFirst.value, new Uint8Array([0x61, 0x62]));
assert.deepEqual(bufSecond.value, new Uint8Array([0x63, 0x64]));
await bufReader.cancel();

const textOut = await Array.fromAsync(
  from(["a,b\\r", "\\nc,d\\n"])
    .pipeThrough(new TextLineTransformStream())
    .pipeThrough(new TextJoinTransformStream(","))
    .pipeThrough(new TextSplitTransformStream(",")),
);
assert.deepEqual(textOut, ["a", "b", "c", "d"]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encoded = (await Array.fromAsync(
  from([encoder.encode("hello world")]).pipeThrough(new BaseNEncoderStream(base64())),
)).join("");
assert.equal(encoded, "aGVsbG8gd29ybGQ=");

const decodedChunks = await Array.fromAsync(
  from([encoded]).pipeThrough(new BaseNDecoderStream(base64())),
);
assert.equal(decoder.decode(Buffer.concat(decodedChunks)), "hello world");

const shorthandEncoded = (await Array.fromAsync(
  from([encoder.encode("hello world")]).pipeThrough(encode(base64(), { lineLength: 4 })),
)).join("");
assert.equal(shorthandEncoded, "aGVs\\nbG8g\\nd29y\\nbGQ=");
const shorthandDecoded = await Array.fromAsync(
  from([encoded]).pipeThrough(decode(base64())),
);
assert.equal(decoder.decode(Buffer.concat(shorthandDecoded)), "hello world");

const subShorthandEncoded = (await Array.fromAsync(
  from([encoder.encode("f")]).pipeThrough(subBase64Encode({ omitPadding: true })),
)).join("");
assert.equal(subShorthandEncoded, "Zg");
const subShorthandDecoded = await Array.fromAsync(
  from(["Zg"]).pipeThrough(subBase64Decode()),
);
assert.equal(decoder.decode(Buffer.concat(subShorthandDecoded)), "f");

const shaDigestStream = new DigestTransformStream(sha256());
const digestPassthrough = await Array.fromAsync(
  from([encoder.encode("ab"), encoder.encode("c")]).pipeThrough(shaDigestStream),
);
assert.equal(decoder.decode(Buffer.concat(digestPassthrough)), "abc");
assert.deepEqual(
  await shaDigestStream.digest,
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode("abc"))),
);

const crcStream = digest(crc32());
await Array.fromAsync(from([encoder.encode("123456789")]).pipeThrough(crcStream));
assert.deepEqual(await crcStream.digest, new Uint8Array([0xcb, 0xf4, 0x39, 0x26]));

const subDigestStream = subSha256Digest();
await Array.fromAsync(from([encoder.encode("abc")]).pipeThrough(subDigestStream));
assert.deepEqual(
  await subDigestStream.digest,
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode("abc"))),
);

const subCrc32cStream = subCrc32cDigest();
await Array.fromAsync(from([encoder.encode("123456789")]).pipeThrough(subCrc32cStream));
assert.deepEqual(await subCrc32cStream.digest, new Uint8Array([0xe3, 0x06, 0x92, 0x83]));
const subSha512Stream = subSha512Digest();
await Array.fromAsync(from([encoder.encode("abc")]).pipeThrough(subSha512Stream));
assert.deepEqual(
  await subSha512Stream.digest,
  new Uint8Array(await crypto.subtle.digest("SHA-512", encoder.encode("abc"))),
);
const subSha384Stream = subSha384Digest();
await Array.fromAsync(from([encoder.encode("abc")]).pipeThrough(subSha384Stream));
assert.deepEqual(
  await subSha384Stream.digest,
  new Uint8Array(await crypto.subtle.digest("SHA-384", encoder.encode("abc"))),
);
const subAdler32Stream = subAdler32Digest();
await Array.fromAsync(from([encoder.encode("Wikipedia")]).pipeThrough(subAdler32Stream));
assert.deepEqual(await subAdler32Stream.digest, new Uint8Array([0x11, 0xe6, 0x03, 0x98]));
const macBytes = await digestStream(
  from([encoder.encode("Hi There")]),
  hmac(sha256(), new Uint8Array(20).fill(0x0b)),
);
assert.equal(
  Buffer.from(macBytes).toString("hex"),
  "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
);
assert.equal(timingSafeEqual(macBytes, macBytes.slice()), true);
assert.equal(timingSafeEqual(macBytes, new Uint8Array(31)), false);
const abcDigest = await digestStream(from([encoder.encode("abc")]), sha256());
await Array.fromAsync(from([encoder.encode("abc")]).pipeThrough(verify(sha256(), abcDigest)));
await assert.rejects(
  Array.fromAsync(from([encoder.encode("abc")]).pipeThrough(verify(sha256(), new Uint8Array(32)))),
  DigestMismatchError,
);
const cryptoKey = new Uint8Array(32).map((_, i) => i);
const cryptoAd = encoder.encode("smoke");
const ciphertext = Buffer.concat(await Array.fromAsync(
  from([encoder.encode("hello "), encoder.encode("streaming encryption")])
    .pipeThrough(encrypt(cryptoKey, { additionalData: cryptoAd, ciphertextSegmentSize: 64 })),
));
const decrypted = Buffer.concat(await Array.fromAsync(
  from([ciphertext]).pipeThrough(new DecryptTransformStream(cryptoKey, {
    additionalData: cryptoAd,
    ciphertextSegmentSize: 64,
  })),
));
assert.equal(decoder.decode(decrypted), "hello streaming encryption");
const tampered = Buffer.from(ciphertext);
tampered[tampered.length - 1] ^= 1;
await assert.rejects(
  Array.fromAsync(from([tampered]).pipeThrough(decrypt(cryptoKey, {
    additionalData: cryptoAd,
    ciphertextSegmentSize: 64,
  }))),
  DecryptError,
);
assert.ok(new EncryptTransformStream(cryptoKey) instanceof TransformStream);
console.log("ESM smoke test passed.");
`,
  );
  runNode(["smoke.mjs"], consumerDir);

  console.log("4. Running CJS require() compatibility smoke test...");
  writeFileSync(
    join(consumerDir, "smoke.cjs"),
    `const assert = require("node:assert/strict");
const specifiers = [
  "@web-stream-transforms/helpers",
  "@web-stream-transforms/helpers/binary",
  "@web-stream-transforms/helpers/text",
  "@web-stream-transforms/base-n",
  "@web-stream-transforms/base-n/hex",
  "@web-stream-transforms/base-n/base32",
  "@web-stream-transforms/base-n/base58",
  "@web-stream-transforms/base-n/base64",
  "@web-stream-transforms/base-n/base85",
  "@web-stream-transforms/digest",
  "@web-stream-transforms/digest/sha256",
  "@web-stream-transforms/digest/sha384",
  "@web-stream-transforms/digest/sha512",
  "@web-stream-transforms/digest/crc32",
  "@web-stream-transforms/digest/crc32c",
  "@web-stream-transforms/digest/adler32",
  "@web-stream-transforms/digest/hmac",
  "@web-stream-transforms/digest/verify",
  "@web-stream-transforms/crypto",
];
for (const s of specifiers) {
  const mod = require(s);
  assert.ok(mod && Object.keys(mod).length > 0, "require(" + s + ") should return exports");
}
console.log("CJS require() smoke test passed.");
`,
  );
  runNode(["smoke.cjs"], consumerDir);

  console.log("5. Running TypeScript declaration (.d.ts) typecheck...");
  writeFileSync(
    join(consumerDir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ESNext",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        strict: true,
        noEmit: true,
        skipLibCheck: false,
      },
      include: ["smoke-types.ts"],
    }, null, 2),
  );
  writeFileSync(
    join(consumerDir, "smoke-types.ts"),
    `import {
  ChunkTransformStream,
  DistinctUntilChangedTransformStream,
  DropTransformStream,
  DropWhileTransformStream,
  FilterTransformStream,
  FlatMapTransformStream,
  MapTransformStream,
  PartitionStream,
  ScanTransformStream,
  SlidingWindowTransformStream,
  TakeTransformStream,
  TakeWhileTransformStream,
  TapTransformStream,
  UniqueTransformStream,
  concat,
  distinctUntilChanged,
  every,
  find,
  forEach,
  partition,
  reduce,
  slidingWindow,
  some,
  toArray,
  unique,
  zip,
} from "@web-stream-transforms/helpers";
import type {
  ChunkOf,
  ConcatOptions,
  DistinctUntilChangedOptions,
  SlidingWindowOptions,
  TerminalOptions,
  ToArrayOptions,
  UniqueOptions,
  ZipOptions,
} from "@web-stream-transforms/helpers";
import {
  BinaryChunkTransformStream,
  BinaryDropTransformStream,
  BinarySplitTransformStream,
  BinaryTakeTransformStream,
} from "@web-stream-transforms/helpers/binary";
import {
  TextJoinTransformStream,
  TextLineTransformStream,
  TextSplitTransformStream,
} from "@web-stream-transforms/helpers/text";
import {
  BaseNDecoderStream,
  BaseNEncoderStream,
  base32,
  base58,
  base64,
  base85,
  decode,
  encode,
  hex,
} from "@web-stream-transforms/base-n";
import type { Base64EncodeOptions, BaseNCodec } from "@web-stream-transforms/base-n";
import { hex as subHex } from "@web-stream-transforms/base-n/hex";
import { base32 as subBase32 } from "@web-stream-transforms/base-n/base32";
import { base58 as subBase58 } from "@web-stream-transforms/base-n/base58";
import { base64 as subBase64, decode as subBase64Decode, encode as subBase64Encode } from "@web-stream-transforms/base-n/base64";
import { base85 as subBase85 } from "@web-stream-transforms/base-n/base85";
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
} from "@web-stream-transforms/digest";
import type {
  DigestAlgorithm,
  DigestStreamOptions,
  DigestTransformStreamOptions,
  HmacCapableAlgorithm,
  VerifyTransformStreamOptions,
} from "@web-stream-transforms/digest";
import { sha256 as subSha256, digest as subSha256Digest } from "@web-stream-transforms/digest/sha256";
import { sha384 as subSha384, digest as subSha384Digest } from "@web-stream-transforms/digest/sha384";
import { sha512 as subSha512, digest as subSha512Digest } from "@web-stream-transforms/digest/sha512";
import { crc32 as subCrc32, digest as subCrc32Digest } from "@web-stream-transforms/digest/crc32";
import { crc32c as subCrc32c, digest as subCrc32cDigest } from "@web-stream-transforms/digest/crc32c";
import { adler32 as subAdler32, digest as subAdler32Digest } from "@web-stream-transforms/digest/adler32";
import { hmac as subHmac } from "@web-stream-transforms/digest/hmac";
import type { HmacCapableAlgorithm as SubHmacCapableAlgorithm } from "@web-stream-transforms/digest/hmac";
import {
  DigestMismatchError as SubDigestMismatchError,
  VerifyTransformStream as SubVerifyTransformStream,
  timingSafeEqual as subTimingSafeEqual,
  verify as subVerify,
} from "@web-stream-transforms/digest/verify";
import type { VerifyTransformStreamOptions as SubVerifyOptions } from "@web-stream-transforms/digest/verify";
import {
  DecryptError as CryptoDecryptError,
  DecryptTransformStream as CryptoDecryptStream,
  EncryptTransformStream as CryptoEncryptStream,
  decrypt as cryptoDecrypt,
  encrypt as cryptoEncrypt,
} from "@web-stream-transforms/crypto";
import type {
  DecryptTransformStreamOptions,
  EncryptTransformStreamOptions,
} from "@web-stream-transforms/crypto";

const hmacCapable: HmacCapableAlgorithm[] = [sha256(), sha384(), sha512(), subSha256(), subSha384(), subSha512()];
const subHmacCapable: SubHmacCapableAlgorithm = sha256();
const digestAlgorithms: DigestAlgorithm[] = [
  ...hmacCapable,
  crc32(),
  crc32c(),
  adler32(),
  subCrc32(),
  subCrc32c(),
  subAdler32(),
  hmac(sha256(), new Uint8Array([1])),
  subHmac(subHmacCapable, new Uint8Array([1])),
];
const digestStreamInstance = new DigestTransformStream(digestAlgorithms[0]!);
const digestPromise: Promise<Uint8Array> = digestStreamInstance.digest;
const digestOptions: DigestTransformStreamOptions = {
  onDigest: (bytes: Uint8Array) => {
    void bytes;
  },
};
const digestShorthand = digest(crc32(), digestOptions);
const subSha256DigestStream = subSha256Digest();
const subSha384DigestStream = subSha384Digest();
const subSha512DigestStream = subSha512Digest();
const subCrc32DigestStream = subCrc32Digest();
const subCrc32cDigestStream = subCrc32cDigest();
const subAdler32DigestStream = subAdler32Digest();
const digestStreamOptions: DigestStreamOptions = { signal: new AbortController().signal };
const digestStreamResult: Promise<Uint8Array> = digestStream(
  new ReadableStream<Uint8Array>(),
  sha512(),
  digestStreamOptions,
);
const verifyOptions: VerifyTransformStreamOptions = {};
const subVerifyOptions: SubVerifyOptions = verifyOptions;
const verifyStream = verify(sha256(), new Uint8Array(32), subVerifyOptions);
const verifyClassStream = new VerifyTransformStream(sha384(), new Uint8Array(48));
const subVerifyStream = subVerify(sha512(), new Uint8Array(64));
const subVerifyClassStream = new SubVerifyTransformStream(sha256(), new Uint8Array(32));
const mismatchError = new DigestMismatchError("sha256");
const subMismatchError = new SubDigestMismatchError("sha512");
const mismatchAlgorithm: string = mismatchError.algorithm;
const timingEqual: boolean = timingSafeEqual(new Uint8Array(32), new Uint8Array(32));
const subTimingEqual: boolean = subTimingSafeEqual(new Uint8Array(0), new Uint8Array(0));
// The digest value type stays plain Uint8Array (not Uint8Array<ArrayBuffer>).
const plainDigestBytes: Uint8Array = sha512().create().digest();
const plainDigestPromise: Promise<Uint8Array> = digestStreamResult;
// @ts-expect-error checksums have no blockLength and cannot be used with hmac()
const hmacCrc = hmac(crc32(), new Uint8Array([1]));
// @ts-expect-error Adler-32 has no blockLength and cannot be used with hmac()
const hmacAdler = hmac(adler32(), new Uint8Array([1]));
// @ts-expect-error hmac() results have no blockLength; nesting is a type error
const hmacNested = hmac(hmac(sha256(), new Uint8Array([1])), new Uint8Array([1]));
const cryptoOptions: EncryptTransformStreamOptions = {
  ciphertextSegmentSize: 65536,
  additionalData: new Uint8Array([1]),
  keyLength: 256,
};
const cryptoDecryptOptions: DecryptTransformStreamOptions = cryptoOptions;
const cryptoSharedOptions: EncryptTransformStreamOptions = cryptoDecryptOptions;
const cryptoEncryptStream: TransformStream<AllowSharedBufferSource, Uint8Array> =
  cryptoEncrypt(new Uint8Array(32), cryptoSharedOptions);
const cryptoDecryptStream = new CryptoDecryptStream(new Uint8Array(16), { keyLength: 128 });
const cryptoEncryptClassStream = new CryptoEncryptStream(new Uint8Array(16));
const cryptoDecryptShorthand = cryptoDecrypt(new Uint8Array(32));
const cryptoError: Error = new CryptoDecryptError();

const codecs: BaseNCodec[] = [
  hex(),
  base32(),
  base58(),
  base64(),
  base85(),
  subHex(),
  subBase32(),
  subBase58(),
  subBase64(),
  subBase85(),
];

const enc = new BaseNEncoderStream(codecs[0]!);
const dec = new BaseNDecoderStream(codecs[0]!);
const shorthandEnc = encode(codecs[0]!, { lineLength: 64 });
const shorthandDec = decode(codecs[0]!, { mode: "record" });
const base64EncodeOptions: Base64EncodeOptions = { omitPadding: true, lineLength: 64 };
const subShorthandEnc = subBase64Encode(base64EncodeOptions);
const subShorthandDec = subBase64Decode({ mode: "record" });
const subShorthandViewEnc = subBase64Encode<DataView>({ omitPadding: true });
const subShorthandBytesDec = subBase64Decode<Uint8Array>({ mode: "record" });
const map = new MapTransformStream((x: number) => String(x));
const asyncMap = new MapTransformStream(async (x: number) => Promise.resolve(String(x)));
const filter = new FilterTransformStream((x: number) => x > 0);
const take = new TakeTransformStream<number>(2);
const takeWhile = new TakeWhileTransformStream((x: number) => x < 10);
const drop = new DropTransformStream<number>(1);
const dropWhile = new DropWhileTransformStream((x: number) => x < 2);
const flatMap = new FlatMapTransformStream((x: number) => [x, x]);
const scan = new ScanTransformStream((acc: number, x: number) => acc + x, 0);
const tap = new TapTransformStream((_x: number) => {});
const chunk = new ChunkTransformStream<number>(2);
const uniqueStream = new UniqueTransformStream<number>();
const uniqueByLength = unique((x: string) => x.length);
const uniqueOptions = unique<number>({ maxTrackedKeys: 8 });
const distinctStream = new DistinctUntilChangedTransformStream<string>();
const distinctByLength = distinctUntilChanged((x: string) => x.length);
const sliding = new SlidingWindowTransformStream<number>(3, { step: 2 });
const slidingShorthand = slidingWindow<number>(2);
const uniqueOptionsType: UniqueOptions<number, number> = { maxTrackedKeys: 4 };
const distinctOptionsType: DistinctUntilChangedOptions<string, number> = {
  keySelector: (x: string) => x.length,
};
const slidingOptionsType: SlidingWindowOptions<number> = { step: 2 };
const terminalOptionsType: TerminalOptions = { onCancelError: () => {} };
const toArrayOptionsType: ToArrayOptions = { maxItems: 4 };
const terminalArray: Promise<number[]> = toArray(new ReadableStream<number>(), toArrayOptionsType);
const terminalForEach: Promise<void> = forEach(new ReadableStream<number>(), () => {}, terminalOptionsType);
const terminalReduce: Promise<number[][]> = reduce<number, number[][]>(
  new ReadableStream<number>(),
  (acc, x) => [...acc, [x]],
  [],
);
const terminalSome: Promise<boolean> = some(new ReadableStream<number>(), x => x > 0);
const terminalEvery: Promise<boolean> = every(new ReadableStream<number>(), async x => x > 0);
const terminalFind: Promise<string | undefined> = find(
  new ReadableStream<string | number>(),
  (x): x is string => typeof x === "string",
);
const terminalFindPlain: Promise<number | undefined> = find(
  new ReadableStream<number>(),
  async x => x > 0,
);
const zipOptionsType: ZipOptions<[number, string]> = { readableStrategy: { highWaterMark: 2 } };
const zipped: ReadableStream<[number, string]> = zip(
  [new ReadableStream<number>(), new ReadableStream<string>()],
  zipOptionsType,
);
const concatOptionsType: ConcatOptions<number | string> = {};
const concatenated: ReadableStream<number | string> = concat(
  [new ReadableStream<number>(), new ReadableStream<string>()],
  concatOptionsType,
);
const chunkOfType: ChunkOf<ReadableStream<boolean>> = true;
const partitionGuard = partition(
  new ReadableStream<string | number>(),
  (x): x is string => typeof x === "string",
);
const partitionGuardStrings: ReadableStream<string> = partitionGuard[0];
const partitionGuardNumbers: ReadableStream<number> = partitionGuard[1];
const isStringValue = (x: unknown): x is string => typeof x === "string";
const partitionGenericGuard = partition(
  new ReadableStream<string | number>(),
  isStringValue,
);
const partitionGenericGuardStrings: ReadableStream<string> = partitionGenericGuard[0];
const partitionGenericGuardNumbers: ReadableStream<number> = partitionGenericGuard[1];
const partitionInlineGenericGuard = partition(
  new ReadableStream<string | number>(),
  (x: unknown): x is string => typeof x === "string",
);
const partitionInlineGenericGuardStrings: ReadableStream<string> = partitionInlineGenericGuard[0];
const partitionInlineGenericGuardNumbers: ReadableStream<number> = partitionInlineGenericGuard[1];
// The reverse assignments catch the unmatched type collapsing to unknown.
const partitionInlineGenericGuardNumbersRoundTrip: typeof partitionInlineGenericGuard[1] = partitionInlineGenericGuardNumbers;
const partitionPlain = partition(new ReadableStream<number>(), x => x > 0);
const partitionStream = new PartitionStream<string | number, string>(
  (x): x is string => typeof x === "string",
  { maxBufferedChunks: 8 },
);
const partitionStreamMatched: ReadableStream<string> = partitionStream.matched;
const partitionStreamUnmatched: ReadableStream<number> = partitionStream.unmatched;
const partitionPlainStream = new PartitionStream<number>(x => x > 0);
const partitionPlainMatched: ReadableStream<number> = partitionPlainStream.matched;
const partitionPlainUnmatched: ReadableStream<number> = partitionPlainStream.unmatched;
// The reverse assignment catches the unmatched type collapsing to never.
const partitionPlainUnmatchedRoundTrip: typeof partitionPlainStream.unmatched = partitionPlainUnmatched;
const partitionGuardOptions = partition(
  new ReadableStream<string | number>(),
  (x): x is string => typeof x === "string",
  {
    matchedStrategy: { size: (s: string) => s.length },
    unmatchedStrategy: { size: (n: number) => n },
  },
);

const binChunk = new BinaryChunkTransformStream(4);
const binTake = new BinaryTakeTransformStream(8);
const binDrop = new BinaryDropTransformStream(2);
const binSplit = new BinarySplitTransformStream(new Uint8Array([10]));
const textLine = new TextLineTransformStream();
const textSplit = new TextSplitTransformStream(",");
const textJoin = new TextJoinTransformStream(",");

void [enc, dec, shorthandEnc, shorthandDec, subShorthandEnc, subShorthandDec, subShorthandViewEnc, subShorthandBytesDec, map, asyncMap, filter, take, takeWhile, drop, dropWhile, flatMap, scan, tap, chunk, partitionGuard, partitionGuardStrings, partitionGuardNumbers, isStringValue, partitionGenericGuard, partitionGenericGuardStrings, partitionGenericGuardNumbers, partitionInlineGenericGuard, partitionInlineGenericGuardStrings, partitionInlineGenericGuardNumbers, partitionInlineGenericGuardNumbersRoundTrip, partitionPlain, partitionStream, partitionStreamMatched, partitionStreamUnmatched, partitionPlainStream, partitionPlainMatched, partitionPlainUnmatched, partitionPlainUnmatchedRoundTrip, partitionGuardOptions, uniqueStream, uniqueByLength, uniqueOptions, distinctStream, distinctByLength, sliding, slidingShorthand, uniqueOptionsType, distinctOptionsType, slidingOptionsType, terminalOptionsType, toArrayOptionsType, terminalArray, terminalForEach, terminalReduce, terminalSome, terminalEvery, terminalFind, terminalFindPlain, zipOptionsType, zipped, concatOptionsType, concatenated, chunkOfType, binChunk, binTake, binDrop, binSplit, textLine, textSplit, textJoin, digestAlgorithms, digestStreamInstance, digestPromise, digestOptions, digestShorthand, subSha256DigestStream, subSha384DigestStream, subSha512DigestStream, subCrc32DigestStream, subCrc32cDigestStream, subAdler32DigestStream, digestStreamResult, verifyStream, verifyClassStream, subVerifyStream, subVerifyClassStream, mismatchError, subMismatchError, mismatchAlgorithm, timingEqual, subTimingEqual, plainDigestBytes, plainDigestPromise, hmacCrc, hmacAdler, hmacNested, cryptoEncryptStream, cryptoDecryptStream, cryptoEncryptClassStream, cryptoDecryptShorthand, cryptoError];
`,
  );
  runNode([tscScript, "--noEmit", "-p", join(consumerDir, "tsconfig.json")], consumerDir);
  console.log("All consumer smoke tests passed!");
}
finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
