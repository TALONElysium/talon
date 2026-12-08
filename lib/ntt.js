// Negacyclic number-theoretic transform for Falcon-512: Z_q[x]/(x^512 + 1), q = 12289.
// The same tables and butterfly order are mirrored in contracts/src/FalconVerifier.sol.
export const Q = 12289, N = 512, LOGN = 9;
const pow = (b, e) => { let r = 1; b %= Q; while (e > 0) { if (e & 1) r = r * b % Q; b = b * b % Q; e >>= 1; } return r; };
// smallest primitive 2N-th root of unity mod q
export const PSI = (() => { for (let g = 2; g < Q; g++) { const p = pow(g, (Q - 1) / (2 * N)); if (pow(p, N) === Q - 1) return p; } throw new Error('no root'); })();
const brv = (x) => { let r = 0; for (let i = 0; i < LOGN; i++) r |= ((x >> i) & 1) << (LOGN - 1 - i); return r; };
export const PSI_REV = new Uint16Array(N), PSI_INV_REV = new Uint16Array(N);
{ const inv = pow(PSI, Q - 2); for (let i = 0; i < N; i++) { PSI_REV[brv(i)] = pow(PSI, i); PSI_INV_REV[brv(i)] = pow(inv, i); } }
export const N_INV = pow(N, Q - 2);

/** Forward NTT, returns a new array of values in [0, q). */
export function ntt(input) {
  const a = Array.from(input, (v) => ((v % Q) + Q) % Q);
  for (let m = 1, t = N; m < N; m <<= 1) {
    t >>= 1;
    for (let i = 0; i < m; i++) { const j1 = 2 * i * t, S = PSI_REV[m + i];
      for (let j = j1; j < j1 + t; j++) { const U = a[j], V = a[j + t] * S % Q; a[j] = (U + V) % Q; a[j + t] = (U - V + Q) % Q; } }
  }
  return a;
}
/** Inverse NTT, returns values in [0, q). */
export function intt(input) {
  const a = Array.from(input);
  for (let m = N, t = 1; m > 1; m >>= 1) {
    const h = m >> 1; let j1 = 0;
    for (let i = 0; i < h; i++) { const S = PSI_INV_REV[h + i];
      for (let j = j1; j < j1 + t; j++) { const U = a[j], V = a[j + t]; a[j] = (U + V) % Q; a[j + t] = (U - V + Q) * S % Q; }
      j1 += 2 * t; }
    t <<= 1;
  }
  return a.map((v) => v * N_INV % Q);
}
/** Schoolbook product in Z_q[x]/(x^N + 1), used only to check the NTT. */
export function mulSchoolbook(a, b) {
  const r = new Array(N).fill(0);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const k = i + j, v = (((a[i] % Q) + Q) % Q) * (((b[j] % Q) + Q) % Q) % Q; if (k < N) r[k] = (r[k] + v) % Q; else r[k - N] = (r[k - N] - v + Q) % Q; }
  return r;
}
