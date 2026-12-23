/**
 * Pure TypeScript RFC 7693 BLAKE2b implementation (unkeyed, digest_size 1..64).
 * Matches Python's `hashlib.blake2b(data, digest_size=n)` bit-for-bit.
 */

const MASK64 = 0xffffffffffffffffn;

const IV = [
  0x6a09e667f3bcc908n,
  0xbb67ae8584caa73bn,
  0x3c6ef372fe94f82bn,
  0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n,
  0x9b05688c2b3e6c1fn,
  0x1f83d9abfb41bd6bn,
  0x5be0cd19137e2179n,
];

const SIGMA: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | ((x << (64n - n)) & MASK64)) & MASK64;
}

function gMix(v: bigint[], a: number, b: number, c: number, d: number, x: bigint, y: bigint): void {
  v[a] = (v[a] + v[b] + x) & MASK64;
  v[d] = rotr64(v[d] ^ v[a], 32n);
  v[c] = (v[c] + v[d]) & MASK64;
  v[b] = rotr64(v[b] ^ v[c], 24n);
  v[a] = (v[a] + v[b] + y) & MASK64;
  v[d] = rotr64(v[d] ^ v[a], 16n);
  v[c] = (v[c] + v[d]) & MASK64;
  v[b] = rotr64(v[b] ^ v[c], 63n);
}

function compress(h: bigint[], block: Uint8Array, offset: number, tLow: bigint, isLast: boolean): void {
  const m = new Array<bigint>(16);
  for (let i = 0; i < 16; i++) {
    const p = offset + i * 8;
    let word = 0n;
    for (let j = 7; j >= 0; j--) {
      word = (word << 8n) | BigInt(block[p + j]);
    }
    m[i] = word;
  }

  const v = new Array<bigint>(16);
  for (let i = 0; i < 8; i++) {
    v[i] = h[i];
    v[i + 8] = IV[i];
  }
  v[12] ^= tLow & MASK64;
  v[13] ^= (tLow >> 64n) & MASK64;
  if (isLast) {
    v[14] ^= MASK64;
  }

  for (let r = 0; r < 12; r++) {
    const s = SIGMA[r];
    gMix(v, 0, 4, 8, 12, m[s[0]], m[s[1]]);
    gMix(v, 1, 5, 9, 13, m[s[2]], m[s[3]]);
    gMix(v, 2, 6, 10, 14, m[s[4]], m[s[5]]);
    gMix(v, 3, 7, 11, 15, m[s[6]], m[s[7]]);
    gMix(v, 0, 5, 10, 15, m[s[8]], m[s[9]]);
    gMix(v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
    gMix(v, 2, 7, 8, 13, m[s[12]], m[s[13]]);
    gMix(v, 3, 4, 9, 14, m[s[14]], m[s[15]]);
  }

  for (let i = 0; i < 8; i++) {
    h[i] = (h[i] ^ v[i] ^ v[i + 8]) & MASK64;
  }
}

const encoder = new TextEncoder();

export function blake2b(input: Uint8Array, digestSize: number): Uint8Array {
  const h = IV.slice();
  h[0] ^= 0x01010000n ^ BigInt(digestSize);

  const len = input.length;
  let offset = 0;
  let t = 0n;

  while (len - offset > 128) {
    t += 128n;
    compress(h, input, offset, t, false);
    offset += 128;
  }

  const lastBlock = new Uint8Array(128);
  const rem = len - offset;
  if (rem > 0) {
    lastBlock.set(input.subarray(offset), 0);
  }
  t += BigInt(rem);
  compress(h, lastBlock, 0, t, true);

  const out = new Uint8Array(digestSize);
  for (let i = 0; i < digestSize; i++) {
    const word = h[i >> 3];
    const shift = BigInt((i & 7) * 8);
    out[i] = Number((word >> shift) & 0xffn);
  }
  return out;
}

export function blake2bHex(str: string, digestSize: number): string {
  const bytes = blake2b(encoder.encode(str), digestSize);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function nextSymbol(context: readonly number[]): number {
  const bytes = new Uint8Array(context.length);
  for (let i = 0; i < context.length; i++) {
    bytes[i] = context[i] & 0xff;
  }
  return blake2b(bytes, 1)[0] % 4;
}

export function randomU(seed: number, channel: string, entity: number | string, counter = 0): number {
  const raw = encoder.encode(`${seed}|${channel}|${entity}|${counter}`);
  const d = blake2b(raw, 8);
  let word = 0n;
  for (let j = 7; j >= 0; j--) {
    word = (word << 8n) | BigInt(d[j]);
  }
  const n = Number(word >> 11n);
  return (n + 0.5) / 9007199254740992;
}
