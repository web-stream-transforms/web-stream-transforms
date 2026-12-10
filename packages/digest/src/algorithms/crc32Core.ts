import type { DigestAlgorithm, DigestHasher } from "../types.js";

function buildTable(reflectedPolynomial: number): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ reflectedPolynomial : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
}

class Crc32Hasher implements DigestHasher {
  private crc = 0xffffffff;

  constructor(private readonly table: Uint32Array) {}

  update(chunk: Uint8Array): void {
    let crc = this.crc;
    for (let i = 0; i < chunk.byteLength; i += 1) {
      crc = this.table[(crc ^ chunk[i]!) & 0xff]! ^ (crc >>> 8);
    }
    this.crc = crc >>> 0;
  }

  digest(): Uint8Array {
    const value = (this.crc ^ 0xffffffff) >>> 0;
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value);
    return out;
  }
}

// Tables are built lazily on first use and cached per polynomial, so creating
// an algorithm (or importing this module) stays cheap and side-effect free.
const tables = new Map<number, Uint32Array>();

function getTable(reflectedPolynomial: number): Uint32Array {
  let table = tables.get(reflectedPolynomial);
  if (table === undefined) {
    table = buildTable(reflectedPolynomial);
    tables.set(reflectedPolynomial, table);
  }
  return table;
}

/** Creates a reflected CRC-32 variant algorithm (init/final XOR `0xFFFFFFFF`) for the given polynomial. */
export function createCrc32Algorithm(name: string, reflectedPolynomial: number): DigestAlgorithm {
  return {
    name,
    byteLength: 4,
    create(): DigestHasher {
      return new Crc32Hasher(getTable(reflectedPolynomial));
    },
  };
}
