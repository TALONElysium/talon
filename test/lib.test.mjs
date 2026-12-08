// Library checks that need no chain: NTT, Falcon encodings against the reference verifier, one-time keys.
import { randomBytes } from 'node:crypto';
import { ntt, intt, mulSchoolbook, Q, N } from '../lib/ntt.js';
import * as falcon from '../lib/falcon.js';
import * as wots from '../lib/wots.js';
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ok  ' : '  FAIL ') + m); };

const r = () => Math.floor(Math.random() * Q), a = Array.from({ length: N }, r), b = Array.from({ length: N }, r);
ok(intt(ntt(a)).every((v, i) => v === a[i]), 'NTT round trip');
ok(intt(ntt(a).map((v, i) => v * ntt(b)[i] % Q)).every((v, i) => v === mulSchoolbook(a, b)[i]), 'NTT product equals schoolbook product');

const seed = new Uint8Array(randomBytes(48)), k1 = falcon.keygen(seed), k2 = falcon.keygen(seed);
ok(Buffer.from(k1.publicKey).equals(Buffer.from(k2.publicKey)), 'Falcon keygen is deterministic from the seed');
const pkNtt = falcon.publicKeyNtt(k1.publicKey);
let good = 0, bad = 0, flipped = 0; const T = 12;
for (let i = 0; i < T; i++) {
  const digest = new Uint8Array(randomBytes(32)), s = falcon.sign(digest, k1.secretKey);
  if (falcon.verifyRaw(s.raw, digest, k1.publicKey) && falcon.verifyLikeContract(pkNtt, digest, s.salt, s.s2).ok) good++;
  const other = new Uint8Array(randomBytes(32)); if (!falcon.verifyLikeContract(pkNtt, other, s.salt, s.s2).ok) bad++;
  const t = s.s2.slice(); t[2 * (i * 37 % N) + 1] ^= 1; if (!falcon.verifyLikeContract(pkNtt, digest, s.salt, t).ok) flipped++;
}
ok(good === T, `${T} Falcon signatures pass both the reference verifier and the contract's algorithm`);
ok(bad === T, 'a signature does not verify for a different message');
ok(flipped === T, 'a one-bit change to s2 is rejected');

const vseed = new Uint8Array(randomBytes(32)), key = wots.deriveKey(vseed, 0), d = new Uint8Array(randomBytes(32)), sig = wots.sign(key, d);
ok(sig.length === 67 * 32, 'one-time signature is 2,144 bytes');
ok(Buffer.from(wots.recover(d, key.seed, sig)).equals(Buffer.from(key.commitment)), 'one-time signature recovers the commitment');
const d2 = d.slice(); d2[0] ^= 0x10; ok(!Buffer.from(wots.recover(d2, key.seed, sig)).equals(Buffer.from(key.commitment)), 'it does not verify for another message');
ok(!Buffer.from(wots.commitmentAt(vseed, 1)).equals(Buffer.from(key.commitment)), 'key 1 differs from key 0');
ok(wots.digits(new Uint8Array(32).fill(0xff)).slice(64).join() === '0,0,0' && wots.digits(new Uint8Array(32)).slice(64).join() === '3,12,0', 'checksum digits at both extremes');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
