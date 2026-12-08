// Hero object: a machined lock whose 67 pins are the 67 hash chains of a one-time vault signature.
// Every few seconds a new one-time key signs a fresh message in the browser and the pins move to its digits.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { wots } from '../../lib/account.js';

export function initHero(canvas, onKey) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene(), pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const cam = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
  const sun = new THREE.DirectionalLight(0xffffff, 2.6); sun.position.set(-6, 10, 5); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 }); sun.shadow.radius = 6; sun.shadow.bias = -0.0004;
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x6b5a00, 0.55));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.34 })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

  const steel = new THREE.MeshStandardMaterial({ color: 0xd9dcde, metalness: 1, roughness: 0.28 }), dark = new THREE.MeshStandardMaterial({ color: 0x141414, metalness: 0.85, roughness: 0.38 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xffd400, metalness: 0.2, roughness: 0.5 }), red = new THREE.MeshStandardMaterial({ color: 0xe2341d, metalness: 0.5, roughness: 0.35 });
  const lock = new THREE.Group(); scene.add(lock);
  const mesh = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.castShadow = m.receiveShadow = true; lock.add(m); return m; };
  mesh(new THREE.CylinderGeometry(3.12, 3.22, 0.5, 128), steel, 0.25);
  mesh(new THREE.CylinderGeometry(3.0, 3.0, 0.06, 128), dark, 0.53);
  mesh(new THREE.CylinderGeometry(1.92, 1.92, 1.25, 96), dark, 0.5 + 0.625);
  mesh(new THREE.CylinderGeometry(1.94, 1.94, 0.14, 96), yellow, 0.92);
  mesh(new THREE.CylinderGeometry(1.74, 1.92, 0.12, 96), steel, 1.81);
  // top face: the mark
  const tc = document.createElement('canvas'); tc.width = tc.height = 1024; const g = tc.getContext('2d');
  g.fillStyle = '#101010'; g.fillRect(0, 0, 1024, 1024); g.translate(512, 512);
  g.strokeStyle = '#ffd400'; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 470, 0, 7); g.stroke();
  for (let i = 0; i < 67; i++) { const a = i / 67 * Math.PI * 2; g.save(); g.rotate(a); g.fillStyle = i >= 64 ? '#e2341d' : '#ffd400'; g.fillRect(-3, -455, 6, i % 8 === 0 ? 46 : 24); g.restore(); }
  g.save(); g.scale(15, 15); g.translate(-20, -20); g.fillStyle = '#ffd400'; g.fill(new Path2D('M9 9c13 0 22 8 22 22-4-8-9-12-16-13l3-4c-3-1-6-2-9-5z')); g.beginPath(); g.arc(13.5, 27.5, 3.2, 0, 7); g.fill(); g.restore();
  const tex = new THREE.CanvasTexture(tc); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const top = new THREE.Mesh(new THREE.CircleGeometry(1.74, 96), new THREE.MeshStandardMaterial({ map: tex, metalness: 0.6, roughness: 0.45 })); top.rotation.x = -Math.PI / 2; top.position.y = 1.871; lock.add(top);
  // pins
  const N = 67, R = 2.5, pins = [], cur = new Float32Array(N), tgt = new Float32Array(N), delay = new Float32Array(N), geo = new THREE.CylinderGeometry(0.098, 0.098, 1, 24);
  for (let i = 0; i < N; i++) { const a = i / N * Math.PI * 2, m = new THREE.Mesh(geo, i >= 64 ? red : steel); m.position.set(Math.sin(a) * R, 0.56, Math.cos(a) * R); m.castShadow = m.receiveShadow = true; lock.add(m); pins.push(m); }
  const H = (d) => 0.22 + d * 0.118;
  let index = 0;
  function rekey(now) {
    const seed = crypto.getRandomValues(new Uint8Array(32)), digest = crypto.getRandomValues(new Uint8Array(32)), d = wots.digits(digest);
    for (let i = 0; i < N; i++) { tgt[i] = H(d[i]); delay[i] = now + i * 0.011; }
    onKey?.({ index: index++, digest, digits: d, seed });
  }
  let w = 0, h = 0, px = 0, py = 0, tx = 0, ty = 0, last = 0, next = 0.5, spin = 0.5;
  addEventListener('pointermove', (e) => { tx = (e.clientX / innerWidth - 0.5) * 2; ty = (e.clientY / innerHeight - 0.5) * 2; }, { passive: true });
  function size() { const r = canvas.getBoundingClientRect(); if (r.width === w && r.height === h) return; w = r.width; h = r.height; renderer.setSize(w, h, false); cam.aspect = w / h; const narrow = w / h < 0.9; cam.position.set(0, narrow ? 11.5 : 9.6, narrow ? 14.5 : 11.6); cam.lookAt(0, 0.2, 0); cam.updateProjectionMatrix(); lock.scale.setScalar(narrow ? 0.9 : 1); }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);
  function frame(ms) {
    requestAnimationFrame(frame); if (!visible) return; size();
    const t = ms / 1000, dt = Math.min(0.05, t - last); last = t;
    if (t > next) { rekey(t); next = t + (reduce ? 1e9 : 4.4); }
    for (let i = 0; i < N; i++) { if (t > delay[i]) cur[i] += (tgt[i] - cur[i]) * Math.min(1, dt * 7); const hh = Math.max(0.02, cur[i]); pins[i].scale.y = hh; pins[i].position.y = 0.56 + hh / 2; }
    px += (tx - px) * 0.05; py += (ty - py) * 0.05; if (!reduce) spin += dt * 0.11;
    lock.rotation.y = spin + px * 0.35; lock.rotation.x = py * 0.07; lock.rotation.z = -px * 0.04;
    renderer.render(scene, cam);
  }
  requestAnimationFrame(frame);
}
