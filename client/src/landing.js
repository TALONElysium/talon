// Front page: hero captions, live readouts, and the lab (real Falcon-512 and one-time signatures in the browser).
import { keccak_256 } from '@noble/hashes/sha3.js';
import { falcon, wots } from '../../lib/account.js';
const $ = (s) => document.querySelector(s), hex = (u, n) => { const s = Array.from(u, (b) => b.toString(16).padStart(2, '0')).join(''); return n && s.length > n ? s.slice(0, n) + '…' : s; };
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

// ---- hero
const canvas = $('#hero-canvas');
if (canvas) import('./hero.js').then(({ initHero }) => initHero(canvas, (k) => { $('#hk-i').textContent = 'One-time key #' + k.index; $('#hk-d').textContent = '0x' + hex(k.digest, 28); })).catch((e) => { console.error(e); canvas.remove(); });
fetch('/api/stats').then((r) => r.json()).then((s) => { if (s.accounts != null) { $('#st-acc').textContent = Number(s.accounts).toLocaleString('en-US'); $('#st-acc-l').textContent = 'accounts'; } }).catch(() => {});
fetch('/api/config').then((r) => r.json()).then((c) => { for (const [id, url] of [['l-x', c.x], ['l-gh', c.github]]) document.querySelectorAll('.' + id).forEach((a) => { if (url) a.href = url; else a.remove(); }); }).catch(() => {});

// ---- lab: Falcon
let fk = null, last = null;
const frow = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
function drawFalcon(extra = '') {
  $('#f-out').innerHTML = (fk ? frow('Public key', `${fk.publicKey.length} bytes · ${hex(fk.publicKey, 44)}`) + frow('Key generated in', fk.ms + ' ms') : frow('Public key', 'none yet')) + extra;
}
$('#f-new').onclick = async () => { $('#f-new').disabled = true; await new Promise((r) => setTimeout(r, 30)); const t = performance.now(), k = falcon.keygen(rand(48)); fk = { ...k, pkNtt: falcon.publicKeyNtt(k.publicKey), ms: Math.round(performance.now() - t) }; last = null; drawFalcon(); $('#f-new').disabled = false; $('#f-sign').disabled = false; };
function check(s2, label) {
  const t = performance.now(), v = falcon.verifyLikeContract(fk.pkNtt, last.digest, last.salt, s2), ms = (performance.now() - t).toFixed(1), pct = Math.min(100, v.norm / falcon.BETA2 * 100);
  drawFalcon(frow('Message', $('#f-msg').value.replace(/</g, '&lt;')) + frow('Digest', '0x' + hex(last.digest, 44)) + frow('Signature', `${last.raw.length} bytes · salt 0x${hex(last.salt, 20)}`) +
    frow('Norm of (s1, s2)', `${v.norm.toLocaleString('en-US')} of ${falcon.BETA2.toLocaleString('en-US')} allowed<div class="normbar"><i style="width:${pct}%"></i><u></u></div>`) +
    frow('Verdict', `<span class="verdict ${v.ok ? '' : 'no'}">${v.ok ? 'accepted' : 'rejected'}</span> ${label} · ${ms} ms`));
}
$('#f-sign').onclick = () => { if (!fk) return; const digest = keccak_256(new TextEncoder().encode($('#f-msg').value)); last = { digest, ...falcon.sign(digest, fk.secretKey) }; check(last.s2, 'same check the contract runs'); $('#f-tamper').disabled = false; };
$('#f-tamper').onclick = () => { if (!last) return; const t = last.s2.slice(); t[2 * Math.floor(Math.random() * 512) + 1] ^= 1 << Math.floor(Math.random() * 3); check(t, 'one bit of the signature flipped'); };

// ---- lab: one-time vault keys
const vseed = rand(32); let vi = 0, digs = new Array(67).fill(0), shown = new Array(67).fill(0);
const ring = $('#ring'), rg = ring.getContext('2d');
function drawRing() {
  const dpr = Math.min(2, devicePixelRatio || 1), W = ring.clientWidth; if (ring.width !== W * dpr) { ring.width = ring.height = W * dpr; }
  rg.setTransform(dpr, 0, 0, dpr, 0, 0); rg.clearRect(0, 0, W, W); rg.translate(W / 2, W / 2); const r0 = W * 0.2, r1 = W * 0.47;
  rg.fillStyle = '#0b0b0b'; rg.beginPath(); rg.arc(0, 0, r0 - 6, 0, 7); rg.fill();
  rg.fillStyle = '#ffd400'; rg.font = `900 ${W * 0.085}px Archivo`; rg.textAlign = 'center'; rg.textBaseline = 'middle'; rg.fillText('#' + vi, 0, -W * 0.012);
  rg.font = `500 ${W * 0.026}px "DM Mono"`; rg.fillText('NEXT KEY', 0, W * 0.058);
  let moving = false;
  for (let i = 0; i < 67; i++) { shown[i] += (digs[i] - shown[i]) * 0.18; if (Math.abs(digs[i] - shown[i]) > 0.02) moving = true; const a = i / 67 * Math.PI * 2 - Math.PI / 2, len = (r1 - r0) * (0.12 + 0.88 * shown[i] / 15);
    rg.save(); rg.rotate(a); rg.fillStyle = '#d9d2bd'; rg.fillRect(r0, -W * 0.009, r1 - r0, W * 0.018); rg.fillStyle = i >= 64 ? '#e2341d' : '#0b0b0b'; rg.fillRect(r0, -W * 0.009, len, W * 0.018); rg.restore(); }
  rg.setTransform(1, 0, 0, 1, 0, 0); if (moving) requestAnimationFrame(drawRing);
}
function vaultOut(html) { $('#v-out').innerHTML = html; }
$('#v-burn').onclick = () => {
  const t = performance.now(), key = wots.deriveKey(vseed, vi), next = wots.commitmentAt(vseed, vi + 1), digest = keccak_256(new TextEncoder().encode('vault action ' + vi + ' ' + hex(next)));
  const sig = wots.sign(key, digest), ok = hex(wots.recover(digest, key.seed, sig)) === hex(key.commitment), ms = (performance.now() - t).toFixed(0);
  digs = wots.digits(digest);
  vaultOut(frow('Key burned', '#' + vi) + frow('Digest', '0x' + hex(digest, 44)) + frow('Digits', digs.slice(0, 64).map((d) => d.toString(16)).join('') + ' + ' + digs.slice(64).map((d) => d.toString(16)).join('')) + frow('Signature', sig.length.toLocaleString('en-US') + ' bytes · 67 chain values') + frow('Commitment', '0x' + hex(key.commitment, 44)) + frow('Next key', '0x' + hex(next, 44)) + frow('Verdict', `<span class="verdict ${ok ? '' : 'no'}">${ok ? 'accepted' : 'rejected'}</span> hashes only · ${ms} ms`));
  vi++; $('#v-burn').textContent = 'Burn key #' + vi; requestAnimationFrame(drawRing);
};
drawFalcon(); vaultOut(frow('Key burned', 'none yet')); document.fonts.ready.then(drawRing); addEventListener('resize', drawRing);
