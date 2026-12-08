// Falcon-512 spending key: key generation and signing come from @noble/post-quantum; this file
// converts keys and signatures into the two encodings the on-chain verifier takes.
import { falcon512 } from '@noble/post-quantum/falcon.js';
import { shake256 } from '@noble/hashes/sha3.js';
import { Q, N, ntt, intt } from './ntt.js';

export const BETA2 = 34034726;

/** 48-byte seed -> { publicKey (897 bytes), secretKey }. Deterministic. */
export const keygen = (seed48) => falcon512.keygen(seed48);

/** Public key bytes -> h, 512 coefficients in [0, q). Header byte 0x09, then 14 bits per coefficient. */
export function decodePublicKey(pk) {
  if (pk.length !== 897 || pk[0] !== 0x09) throw new Error('not a Falcon-512 public key');
  const h = new Array(N); let acc = 0, bits = 0, p = 1;
  for (let i = 0; i < N; i++) { while (bits < 14) { acc = (acc << 8) | pk[p++]; bits += 8; } bits -= 14; h[i] = (acc >>> bits) & 0x3fff; acc &= (1 << bits) - 1; if (h[i] >= Q) throw new Error('bad coefficient'); }
  return h;
}
const u16be = (arr) => { const out = new Uint8Array(arr.length * 2); arr.forEach((v, i) => { out[2 * i] = (v >> 8) & 0xff; out[2 * i + 1] = v & 0xff; }); return out; };
/** The form the contract stores a commitment to: NTT(h) as 512 big-endian uint16. */
export const publicKeyNtt = (pk) => u16be(ntt(decodePublicKey(pk)));

/** Falcon's Golomb-Rice decompression (specification, algorithm 18). */
export function decompress(data) {
  const s = new Int16Array(N); let pos = 0;
  const bit = () => { if (pos >= data.length * 8) throw new Error('signature too short'); const b = (data[pos >> 3] >> (7 - (pos & 7))) & 1; pos++; return b; };
  for (let i = 0; i < N; i++) {
    const sign = bit(); let low = 0; for (let j = 0; j < 7; j++) low = (low << 1) | bit();
    let k = 0; while (bit() === 0) { if (++k > 95) throw new Error('bad signature'); }
    const v = low + (k << 7); if (sign && v === 0) throw new Error('bad signature'); s[i] = sign ? -v : v;
  }
  while (pos < data.length * 8) if (bit()) throw new Error('bad signature');
  return s;
}

/** Sign a 32-byte digest. Returns the 40-byte salt and s2 as 512 big-endian int16 (what the contract takes). */
export function sign(digest32, secretKey) {
  const sig = falcon512.sign(digest32, secretKey);
  if (sig[0] !== 0x39) throw new Error('unexpected signature header');
  const salt = sig.slice(1, 41), s2 = decompress(sig.subarray(41));
  return { salt, s2: u16be(Array.from(s2, (v) => v & 0xffff)), raw: sig };
}
export const verifyRaw = (rawSig, digest32, publicKey) => falcon512.verify(rawSig, digest32, publicKey);

/** The same check the contract runs, in JS. Used by tests and by the site's "verify here" panel. */
export function verifyLikeContract(pkNtt, digest32, salt, s2) {
  const x = shake256.create().update(salt).update(digest32); const c = [];
  while (c.length < N) { const t = x.xof(2), w = (t[0] << 8) | t[1]; if (w < 5 * Q) c.push(w % Q); }
  const rd = (b, i) => (b[2 * i] << 8) | b[2 * i + 1], sgn = (v) => (v >= 0x8000 ? v - 0x10000 : v);
  const s = Array.from({ length: N }, (_, i) => sgn(rd(s2, i))), hn = Array.from({ length: N }, (_, i) => rd(pkNtt, i));
  const prod = intt(ntt(s).map((v, i) => v * hn[i] % Q)); let norm = 0;
  for (let i = 0; i < N; i++) { let s1 = (c[i] - prod[i] + Q) % Q; if (s1 > Q >> 1) s1 = Q - s1; norm += s1 * s1 + s[i] * s[i]; }
  return { ok: norm <= BETA2, norm };
}
