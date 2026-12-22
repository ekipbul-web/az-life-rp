import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const models = {};

let policeModelsPromise = null;
export function loadPoliceModels() {
  if (policeModelsPromise) return policeModelsPromise;
  const base = import.meta.env.BASE_URL || './';
  const loader = new GLTFLoader();
  const files = {
    carPoliceLambo: '2010_lamborghini_sesto_elemento_-_patrol.glb',
    carPoliceShelby: '2013_ford_shelby_gt500_-_patrol.glb',
    carPoliceGtr: '2013_nissan_gt-r_black_edition_ultimate_-_patrol.glb',
  };
  policeModelsPromise = Promise.all(Object.entries(files).map(([key, file]) => new Promise((resolve, reject) => {
    loader.load(`${base}models/police/${file}`, (gltf) => { models[key] = gltf; resolve(gltf); }, undefined, reject);
  }))).catch((error) => { policeModelsPromise = null; throw error; });
  return policeModelsPromise;
}

export function loadModels(onProgress) {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (url, loaded, total) => onProgress && onProgress(loaded / total);
  const loader = new GLTFLoader(manager);
  const base = import.meta.env.BASE_URL || './';
  const list = { man: 'man.glb', carModern: 'car_modern.glb', carWedge: 'car_wedge.glb' };
  return Promise.all(Object.entries(list).map(([k, f]) =>
    new Promise((res, rej) => loader.load(`${base}models/${f}`, (g) => { models[k] = g; res(); }, undefined, rej)
  )));
}

// ---------- procedural canvas textures ----------
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Facade tile: 4x4 bays. Returns {map, emissive}. One bay = 3.5m x 3.2m
export function makeFacade(wallHex, seed, opts = {}) {
  const S = 512, bay = S / 4;
  const c = canvas(S, S), e = canvas(S, S);
  const g = c.getContext('2d'), ge = e.getContext('2d');
  const r = rng(seed);
  g.fillStyle = wallHex; g.fillRect(0, 0, S, S);
  // limestone noise
  for (let i = 0; i < 2600; i++) {
    const v = r() * 40 - 20; g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${Math.abs(v) / 260})`;
    g.fillRect(r() * S, r() * S, 2 + r() * 6, 1 + r() * 3);
  }
  // stone course lines
  g.fillStyle = 'rgba(0,0,0,0.07)';
  for (let y = 0; y < S; y += 16) g.fillRect(0, y, S, 1);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S);
  for (let by = 0; by < 4; by++) for (let bx = 0; bx < 4; bx++) {
    const x = bx * bay, y = by * bay;
    const wx = x + bay * 0.2, wy = y + bay * 0.14, ww = bay * 0.6, wh = bay * 0.52;
    // frame
    g.fillStyle = opts.trim || 'rgba(255,255,255,0.35)'; g.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
    const lit = r() < 0.42;
    const grad = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
    if (lit) { grad.addColorStop(0, '#ffd88a'); grad.addColorStop(1, '#ffb55a'); }
    else { grad.addColorStop(0, '#34485e'); grad.addColorStop(0.5, '#6b8196'); grad.addColorStop(1, '#2a3846'); }
    g.fillStyle = grad; g.fillRect(wx, wy, ww, wh);
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(wx + ww / 2 - 1, wy, 3, wh); g.fillRect(wx, wy + wh * 0.35, ww, 2);
    if (lit) { ge.fillStyle = '#ffc870'; ge.fillRect(wx, wy, ww, wh); ge.fillStyle = '#000'; ge.fillRect(wx + ww / 2 - 1, wy, 3, wh); }
    // balcony
    if (opts.balcony !== false && r() < 0.6) {
      g.fillStyle = 'rgba(40,40,45,0.9)'; g.fillRect(wx - 8, wy + wh + 4, ww + 16, 5);
      for (let i = 0; i < 9; i++) g.fillRect(wx - 6 + i * ((ww + 12) / 8), wy + wh + 4, 2, 15);
      g.fillRect(wx - 8, wy + wh + 18, ww + 16, 3);
    }
  }
  // floor band every row
  g.fillStyle = 'rgba(0,0,0,0.12)';
  for (let by = 0; by < 4; by++) g.fillRect(0, by * bay + bay - 5, S, 5);
  return { map: tex(c), emissive: tex(e) };
}

export function makeAsphalt() {
  const c = canvas(256, 224), g = c.getContext('2d'); const r = rng(7);
  g.fillStyle = '#3b3d42'; g.fillRect(0, 0, 256, 224);
  for (let i = 0; i < 3500; i++) { const v = 40 + r() * 40; g.fillStyle = `rgba(${v},${v},${v + 4},0.35)`; g.fillRect(r() * 256, r() * 224, 1 + r() * 2, 1 + r() * 2); }
  // edge lines
  g.fillStyle = '#d9d9d9'; g.fillRect(0, 6, 256, 4); g.fillRect(0, 214, 256, 4);
  // dashed centre
  g.fillStyle = '#e9e9e9'; g.fillRect(16, 109, 96, 5); g.fillRect(144, 109, 96, 5);
  return tex(c);
}
export function makePlainAsphalt() {
  const c = canvas(128, 128), g = c.getContext('2d'); const r = rng(9);
  g.fillStyle = '#3b3d42'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1500; i++) { const v = 40 + r() * 40; g.fillStyle = `rgba(${v},${v},${v + 4},0.35)`; g.fillRect(r() * 128, r() * 128, 1 + r() * 2, 1 + r() * 2); }
  return tex(c);
}
export function makeZebra() {
  const c = canvas(128, 64), g = c.getContext('2d');
  g.clearRect(0, 0, 128, 64); g.fillStyle = 'rgba(235,235,235,0.92)';
  for (let i = 0; i < 8; i++) g.fillRect(i * 16 + 2, 0, 9, 64);
  return tex(c);
}
export function makePavers(base = '#b8b2a6', line = 'rgba(0,0,0,0.18)') {
  const c = canvas(256, 256), g = c.getContext('2d'); const r = rng(21);
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) for (let x = 0; x < 256; x += 32) {
    const v = (r() * 24 - 12) | 0; g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${Math.abs(v) / 120})`; g.fillRect(x, y, 32, 32);
  }
  g.fillStyle = line; for (let i = 0; i <= 256; i += 32) { g.fillRect(i, 0, 1.5, 256); g.fillRect(0, i, 256, 1.5); }
  return tex(c);
}
export function makeGround() {
  const c = canvas(256, 256), g = c.getContext('2d'); const r = rng(33);
  g.fillStyle = '#9b9272'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4000; i++) { const v = r() * 50 - 25; g.fillStyle = `rgba(${v > 0 ? 255 : 30},${v > 0 ? 240 : 20},${v > 0 ? 200 : 10},${Math.abs(v) / 200})`; g.fillRect(r() * 256, r() * 256, 2 + r() * 4, 2 + r() * 4); }
  return tex(c);
}
export function makeWater() {
  const c = canvas(256, 256), g = c.getContext('2d'); const r = rng(5);
  g.fillStyle = '#17678c'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 260; i++) {
    g.strokeStyle = `rgba(190,235,255,${0.05 + r() * 0.12})`; g.lineWidth = 1 + r() * 1.5;
    const x = r() * 256, y = r() * 256; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 10, y - 3, x + 22, y); g.stroke();
  }
  return tex(c);
}
export function makeFlag() {
  const c = canvas(256, 128), g = c.getContext('2d');
  g.fillStyle = '#00b5e2'; g.fillRect(0, 0, 256, 43);
  g.fillStyle = '#ef3340'; g.fillRect(0, 43, 256, 42);
  g.fillStyle = '#509e2f'; g.fillRect(0, 85, 256, 43);
  g.fillStyle = '#fff'; g.beginPath(); g.arc(122, 64, 17, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ef3340'; g.beginPath(); g.arc(128, 64, 14, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff'; g.beginPath();
  for (let i = 0; i < 16; i++) { const rr = i % 2 ? 4 : 9; const a = i * Math.PI / 8; g.lineTo(142 + rr * Math.cos(a), 64 + rr * Math.sin(a)); }
  g.closePath(); g.fill();
  return tex(c, false);
}
export function makeSign(text, sub, color = '#0e1424', accent = '#ffcc33') {
  const c = canvas(512, 128), g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, 512, 128);
  g.fillStyle = accent; g.fillRect(0, 0, 512, 8); g.fillRect(0, 120, 512, 8);
  g.fillStyle = '#fff'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, sub ? 52 : 64);
  if (sub) { g.fillStyle = accent; g.font = '28px sans-serif'; g.fillText(sub, 256, 98); }
  return tex(c, false);
}
export function makeLabel(text, color = '#ffffff') {
  const c = canvas(512, 96), g = c.getContext('2d');
  g.font = 'bold 44px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = Math.min(500, g.measureText(text).width + 40);
  g.fillStyle = 'rgba(8,12,24,0.72)';
  g.beginPath(); g.roundRect((512 - w) / 2, 10, w, 76, 18); g.fill();
  g.fillStyle = color; g.fillText(text, 256, 50);
  return tex(c, false);
}
export function makeBubble(text, color = '#ffffff') {
  const lines = []; const words = text.split(' '); let cur = '';
  const c0 = canvas(8, 8).getContext('2d'); c0.font = 'bold 34px sans-serif';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (c0.measureText(t).width > 460 && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur);
  const h = 30 + lines.length * 42;
  const c = canvas(512, 256), g = c.getContext('2d');
  g.fillStyle = 'rgba(10,14,26,0.82)'; g.beginPath(); g.roundRect(6, 256 - h - 24, 500, h, 22); g.fill();
  g.fillStyle = color; g.font = 'bold 34px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, 256, 256 - h - 24 + 36 + i * 42));
  return { texture: tex(c, false), aspect: 2 };
}
