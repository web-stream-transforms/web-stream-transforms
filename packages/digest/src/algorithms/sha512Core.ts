import type { DigestHasher, HmacCapableAlgorithm } from "../types.js";

// SHA-512 round constants (FIPS 180-4), split into high/low 32-bit halves.
// 64-bit words are handled as hi/lo `number` pairs throughout: BigInt
// arithmetic would allocate on every word operation.
const K_HI = new Uint32Array([
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
  0xca273ece,
  0xd186b8c7,
  0xeada7dd6,
  0xf57d4f7f,
  0x06f067aa,
  0x0a637dc5,
  0x113f9804,
  0x1b710b35,
  0x28db77f5,
  0x32caab7b,
  0x3c9ebe0a,
  0x431d67c4,
  0x4cc5d4be,
  0x597f299c,
  0x5fcb6fab,
  0x6c44198c,
]);
const K_LO = new Uint32Array([
  0xd728ae22,
  0x23ef65cd,
  0xec4d3b2f,
  0x8189dbbc,
  0xf348b538,
  0xb605d019,
  0xaf194f9b,
  0xda6d8118,
  0xa3030242,
  0x45706fbe,
  0x4ee4b28c,
  0xd5ffb4e2,
  0xf27b896f,
  0x3b1696b1,
  0x25c71235,
  0xcf692694,
  0x9ef14ad2,
  0x384f25e3,
  0x8b8cd5b5,
  0x77ac9c65,
  0x592b0275,
  0x6ea6e483,
  0xbd41fbd4,
  0x831153b5,
  0xee66dfab,
  0x2db43210,
  0x98fb213f,
  0xbeef0ee4,
  0x3da88fc2,
  0x930aa725,
  0xe003826f,
  0x0a0e6e70,
  0x46d22ffc,
  0x5c26c926,
  0x5ac42aed,
  0x9d95b3df,
  0x8baf63de,
  0x3c77b2a8,
  0x47edaee6,
  0x1482353b,
  0x4cf10364,
  0xbc423001,
  0xd0f89791,
  0x0654be30,
  0xd6ef5218,
  0x5565a910,
  0x5771202a,
  0x32bbd1b8,
  0xb8d2d0c8,
  0x5141ab53,
  0xdf8eeb99,
  0xe19b48a8,
  0xc5c95a63,
  0xe3418acb,
  0x7763e373,
  0xd6b2b8a3,
  0x5defb2fc,
  0x43172f60,
  0xa1f0ab72,
  0x1a6439ec,
  0x23631e28,
  0xde82bde9,
  0xb2c67915,
  0xe372532b,
  0xea26619c,
  0x21c0c207,
  0xcde0eb1e,
  0xee6ed178,
  0x72176fba,
  0xa2c898a6,
  0xbef90dae,
  0x131c471b,
  0x23047d84,
  0x40c72493,
  0x15c9bebc,
  0x9c100d4c,
  0xcb3e42b6,
  0xfc657e2a,
  0x3ad6faec,
  0x4a475817,
]);

// Rotation helpers return scalars (no tuple allocation). Precondition:
// `n` is one of the SHA-512 rotation amounts (1, 8, 14, 18, 19, 28, 34, 39,
// 41, 61); `n` is never 0 or 32, so no guard branch is needed. Amounts
// above 32 swap the halves first — masking the shift with `& 31` would lose
// the swap and corrupt the result, because JS shifts are modulo 32.
function rotrHi(hi: number, lo: number, n: number): number {
  return n < 32
    ? ((hi >>> n) | (lo << (32 - n))) >>> 0
    : ((lo >>> (n - 32)) | (hi << (64 - n))) >>> 0;
}

function rotrLo(hi: number, lo: number, n: number): number {
  return n < 32
    ? ((lo >>> n) | (hi << (32 - n))) >>> 0
    : ((hi >>> (n - 32)) | (lo << (64 - n))) >>> 0;
}

// Logical right shift by `n` (< 32); zeroes enter the high half.
function shrHi(hi: number, n: number): number {
  return hi >>> n;
}

function shrLo(hi: number, lo: number, n: number): number {
  return ((lo >>> n) | (hi << (32 - n))) >>> 0;
}

// Multi-term 64-bit addition via bulk summation plus carry extraction.
// `sumLo` is the plain `number` sum of the low halves (each already
// normalized with `>>> 0`, at most 5 terms, so far below 2^53 and exact);
// `sumHi` is the sum of the high halves. Pairwise carry checks such as
// `lo < aLo` are avoided: JS bitwise results are signed 32-bit, and mixing
// un-normalized values into carry comparisons silently corrupts the sum.
function addHi(sumHi: number, sumLo: number): number {
  return (sumHi + Math.floor(sumLo / 0x100000000)) >>> 0;
}

function addLo(sumLo: number): number {
  return sumLo - Math.floor(sumLo / 0x100000000) * 0x100000000;
}

class Sha512Hasher implements DigestHasher {
  private readonly stateHi: Uint32Array;
  private readonly stateLo: Uint32Array;
  private readonly block = new Uint8Array(128);
  private blockLength = 0;
  private totalLength = 0;
  private readonly wHi = new Uint32Array(80);
  private readonly wLo = new Uint32Array(80);

  constructor(
    initialHi: readonly number[],
    initialLo: readonly number[],
    private readonly byteLength: number,
  ) {
    this.stateHi = new Uint32Array(initialHi);
    this.stateLo = new Uint32Array(initialLo);
  }

  update(chunk: Uint8Array): void {
    this.totalLength += chunk.byteLength;
    let offset = 0;
    if (this.blockLength > 0) {
      const take = Math.min(128 - this.blockLength, chunk.byteLength);
      this.block.set(chunk.subarray(0, take), this.blockLength);
      this.blockLength += take;
      offset += take;
      if (this.blockLength === 128) {
        this.processBlock(this.block, 0);
        this.blockLength = 0;
      }
    }
    while (offset + 128 <= chunk.byteLength) {
      this.processBlock(chunk, offset);
      offset += 128;
    }
    if (offset < chunk.byteLength) {
      this.block.set(chunk.subarray(offset), 0);
      this.blockLength = chunk.byteLength - offset;
    }
  }

  digest(): Uint8Array {
    // 128-bit length field: the high 64 bits are always zero (see the
    // input-length limit documented on the factories), the low 64 bits are
    // the bit length. The zero bytes are written explicitly rather than
    // relying on the tail buffer being freshly zero-initialized.
    const bitLengthHigh = Math.floor(this.totalLength / 0x20000000);
    const bitLengthLow = (this.totalLength % 0x20000000) * 8;
    const paddingLength = this.blockLength < 112 ? 112 - this.blockLength : 240 - this.blockLength;
    const tail = new Uint8Array(paddingLength + 16);
    tail[0] = 0x80;
    tail.fill(0, paddingLength, paddingLength + 8);
    const tailView = new DataView(tail.buffer);
    tailView.setUint32(paddingLength + 8, bitLengthHigh);
    tailView.setUint32(paddingLength + 12, bitLengthLow);
    this.update(tail);
    // Only the truncated length is allocated and written, so a SHA-384
    // result never carries the remaining state words in its backing buffer.
    const out = new Uint8Array(this.byteLength);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < this.byteLength / 8; i += 1) {
      outView.setUint32(i * 8, this.stateHi[i]!);
      outView.setUint32(i * 8 + 4, this.stateLo[i]!);
    }
    return out;
  }

  private processBlock(data: Uint8Array, offset: number): void {
    const wHi = this.wHi;
    const wLo = this.wLo;
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 8;
      wHi[i] = ((data[j]! << 24) | (data[j + 1]! << 16) | (data[j + 2]! << 8) | data[j + 3]!) >>> 0;
      wLo[i] = ((data[j + 4]! << 24) | (data[j + 5]! << 16) | (data[j + 6]! << 8) | data[j + 7]!) >>> 0;
    }
    for (let i = 16; i < 80; i += 1) {
      const xHi = wHi[i - 15]!;
      const xLo = wLo[i - 15]!;
      const s0Hi = (rotrHi(xHi, xLo, 1) ^ rotrHi(xHi, xLo, 8) ^ shrHi(xHi, 7)) >>> 0;
      const s0Lo = (rotrLo(xHi, xLo, 1) ^ rotrLo(xHi, xLo, 8) ^ shrLo(xHi, xLo, 7)) >>> 0;
      const yHi = wHi[i - 2]!;
      const yLo = wLo[i - 2]!;
      const s1Hi = (rotrHi(yHi, yLo, 19) ^ rotrHi(yHi, yLo, 61) ^ shrHi(yHi, 6)) >>> 0;
      const s1Lo = (rotrLo(yHi, yLo, 19) ^ rotrLo(yHi, yLo, 61) ^ shrLo(yHi, yLo, 6)) >>> 0;
      const sumLo = wLo[i - 16]! + s0Lo + wLo[i - 7]! + s1Lo;
      wHi[i] = addHi(wHi[i - 16]! + s0Hi + wHi[i - 7]! + s1Hi, sumLo);
      wLo[i] = addLo(sumLo);
    }

    let aHi = this.stateHi[0]!;
    let aLo = this.stateLo[0]!;
    let bHi = this.stateHi[1]!;
    let bLo = this.stateLo[1]!;
    let cHi = this.stateHi[2]!;
    let cLo = this.stateLo[2]!;
    let dHi = this.stateHi[3]!;
    let dLo = this.stateLo[3]!;
    let eHi = this.stateHi[4]!;
    let eLo = this.stateLo[4]!;
    let fHi = this.stateHi[5]!;
    let fLo = this.stateLo[5]!;
    let gHi = this.stateHi[6]!;
    let gLo = this.stateLo[6]!;
    let hHi = this.stateHi[7]!;
    let hLo = this.stateLo[7]!;
    for (let i = 0; i < 80; i += 1) {
      const s1Hi = (rotrHi(eHi, eLo, 14) ^ rotrHi(eHi, eLo, 18) ^ rotrHi(eHi, eLo, 41)) >>> 0;
      const s1Lo = (rotrLo(eHi, eLo, 14) ^ rotrLo(eHi, eLo, 18) ^ rotrLo(eHi, eLo, 41)) >>> 0;
      const chHi = ((eHi & fHi) ^ (~eHi & gHi)) >>> 0;
      const chLo = ((eLo & fLo) ^ (~eLo & gLo)) >>> 0;
      const temp1SumLo = hLo + s1Lo + chLo + K_LO[i]! + wLo[i]!;
      const temp1Hi = addHi(hHi + s1Hi + chHi + K_HI[i]! + wHi[i]!, temp1SumLo);
      const temp1Lo = addLo(temp1SumLo);
      const s0Hi = (rotrHi(aHi, aLo, 28) ^ rotrHi(aHi, aLo, 34) ^ rotrHi(aHi, aLo, 39)) >>> 0;
      const s0Lo = (rotrLo(aHi, aLo, 28) ^ rotrLo(aHi, aLo, 34) ^ rotrLo(aHi, aLo, 39)) >>> 0;
      const majHi = ((aHi & bHi) ^ (aHi & cHi) ^ (bHi & cHi)) >>> 0;
      const majLo = ((aLo & bLo) ^ (aLo & cLo) ^ (bLo & cLo)) >>> 0;
      const temp2SumLo = s0Lo + majLo;
      const temp2Hi = addHi(s0Hi + majHi, temp2SumLo);
      const temp2Lo = addLo(temp2SumLo);
      hHi = gHi;
      hLo = gLo;
      gHi = fHi;
      gLo = fLo;
      fHi = eHi;
      fLo = eLo;
      const eSumLo = dLo + temp1Lo;
      eHi = addHi(dHi + temp1Hi, eSumLo);
      eLo = addLo(eSumLo);
      dHi = cHi;
      dLo = cLo;
      cHi = bHi;
      cLo = bLo;
      bHi = aHi;
      bLo = aLo;
      const aSumLo = temp1Lo + temp2Lo;
      aHi = addHi(temp1Hi + temp2Hi, aSumLo);
      aLo = addLo(aSumLo);
    }

    const finalsHi = [aHi, bHi, cHi, dHi, eHi, fHi, gHi, hHi];
    const finalsLo = [aLo, bLo, cLo, dLo, eLo, fLo, gLo, hLo];
    for (let i = 0; i < 8; i += 1) {
      const sumLo = this.stateLo[i]! + finalsLo[i]!;
      this.stateHi[i] = addHi(this.stateHi[i]! + finalsHi[i]!, sumLo);
      this.stateLo[i] = addLo(sumLo);
    }
  }
}

/** Creates a SHA-512-family algorithm (shared core; SHA-384 truncates). */
export function createSha512Algorithm(
  name: string,
  byteLength: number,
  initialHi: readonly number[],
  initialLo: readonly number[],
): HmacCapableAlgorithm {
  return {
    name,
    byteLength,
    blockLength: 128,
    create(): DigestHasher {
      return new Sha512Hasher(initialHi, initialLo, byteLength);
    },
  };
}
