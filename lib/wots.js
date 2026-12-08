// Winternitz one-time signatures over keccak256 (w = 16), mirrored by contracts/src/Winternitz.sol.
// 64 message digits + 3 checksum digits = 67 chains of 15 steps. One key signs one message.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const CHAINS = 67, STEPS = 15;
const cat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of a) { out.set(x, o); o += x.length; } return out; };
const word = (n) => { const b = new Uint8Array(32); let v = BigInt(n); for (let i = 31; i >= 0 && v > 0n; i--) { b[i] = Number(v & 0xffn); v >>= 8n; } return b; };
const F = (seed, chain, step, x) => keccak_256(cat(seed, word(chain), word(step), x));
const walk = (seed, chain, from, to, x) => { for (let j = from; j < to; j++) x = F(seed, chain, j, x); return x; };

/** 64 nibbles of the digest, then a 3-digit checksum. */
export function digits(digest32) {
  const d = []; let sum = 0;
  for (let i = 0; i < 32; i++) { d.push(digest32[i] >> 4, digest32[i] & 15); }
  for (const v of d) sum += 15 - v;
  d.push((sum >> 8) & 15, (sum >> 4) & 15, sum & 15);
  return d;
}

/** One-time key number `index` derived from the vault seed. */
export function deriveKey(vaultSeed, index) {
  const tag = (label) => hmac(sha256, vaultSeed, cat(new TextEncoder().encode('talon/vault/' + label + '/'), word(index)));
  const seed = tag('seed'), sk = [], pk = [];
  for (let i = 0; i < CHAINS; i++) { const s = hmac(sha256, vaultSeed, cat(new TextEncoder().encode('talon/vault/sk/'), word(index), word(i))); sk.push(s); pk.push(walk(seed, i, 0, STEPS, s)); }
  return { index, seed, sk, commitment: keccak_256(cat(seed, ...pk)) };
}
export const commitmentAt = (vaultSeed, index) => deriveKey(vaultSeed, index).commitment;

/** Sign a 32-byte digest with a one-time key. Returns the 67 x 32-byte signature. */
export function sign(key, digest32) {
  const d = digits(digest32);
  return cat(...key.sk.map((s, i) => walk(key.seed, i, 0, d[i], s)));
}
/** Recompute the commitment a signature implies (what the contract does). */
export function recover(digest32, seed, sig) {
  const d = digits(digest32), pk = [];
  for (let i = 0; i < CHAINS; i++) pk.push(walk(seed, i, d[i], STEPS, sig.subarray(32 * i, 32 * i + 32)));
  return keccak_256(cat(seed, ...pk));
}
