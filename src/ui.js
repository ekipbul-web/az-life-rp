import { R, CENTERS } from './world.js';
import { sfx } from './audio.js';
import { esc } from './api.js';
import { t } from './locale.js';

export const $ = (id) => document.getElementById(id);
export function show(id, on = true) { $(id).classList.toggle('hidden', !on); }

/** DİQQƏT: `html` etibarlı (statik) mətn olmalıdır. İstifadəçi/server məlumatı üçün esc() və ya txt() işlət. */
export function h(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) { e.innerHTML = t(html); const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT); while(w.nextNode())w.currentNode.__azrpAlreadyLocalized=true; } return e; }

export function txt(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = t(text); if(e.firstChild)e.firstChild.__azrpAlreadyLocalized=true; return e; }

export function toast(msg, kind = '') {
  const d = h('div', kind); d.textContent = t(msg); if(d.firstChild)d.firstChild.__azrpAlreadyLocalized=true; $('toast').appendChild(d);
  while ($('toast').children.length > 4) $('toast').firstChild.remove();
  setTimeout(() => d.remove(), 3700);
  if (kind === 'err') sfx.err(); else if (kind === 'money') sfx.money(); else if (kind === 'ok') sfx.ok();
}

export function chatAdd(text, color = '#fff') {
  const d = h('div'); d.textContent = t(text); d.style.color = color; $('chatLog').appendChild(d);
  while ($('chatLog').children.length > 6) $('chatLog').firstChild.remove();
  setTimeout(() => d.remove(), 14000);
}

// ---------- modal ----------
let onClose = null;
export function modalOpen() { return !$('modal').classList.contains('hidden'); }
export function openModal(title, build, close) {
  const p = $('modalPanel'); p.innerHTML = '';
  const head = h('div', 'mhead'); head.appendChild(h('h2', '', title));
  const x = h('button', 'btn x', '✕'); x.onclick = () => closeModal(); head.appendChild(x);
  p.appendChild(head);
  const body = h('div', 'mbody'); p.appendChild(body);
  build(body, p);
  onClose = close || null;
  show('modal', true);
}
export function closeModal() { show('modal', false); const f = onClose; onClose = null; if (f) f(); }

export function itemRow(icon, name, sub, price, btnLabel, onClick, disabled = false) {
  const r = h('div', 'item');
  r.appendChild(h('div', 'ic', esc(icon)));
  const t = h('div', 'tx', `<b>${esc(name)}</b><span>${esc(sub || '')}</span>`); r.appendChild(t);
  if (price !== null && price !== undefined) r.appendChild(h('div', 'pr', price === 0 ? 'Pulsuz' : `₼ ${fmt(price)}`));
  if (btnLabel) { const b = h('button', 'btn small', btnLabel); b.disabled = disabled; b.onclick = () => { sfx.tap(); onClick && onClick(b); }; r.appendChild(b); }
  return r;
}
export const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('az', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

export function swatches(container, values, current, onPick, isColor = true) {
  container.innerHTML = '';
  values.forEach((v, i) => {
    const el = h('i'); const key = isColor ? v : i;
    el.style.background = isColor ? (typeof v === 'string' ? v : `rgb(${v.map((c) => Math.round(Math.pow(c, 1 / 2.2) * 255)).join(',')})`) : '#888';
    if (key === current) el.classList.add('on');
    el.onclick = () => { onPick(key); swatches(container, values, key, onPick, isColor); sfx.tap(); };
    container.appendChild(el);
  });
}

// ---------- HUD ----------
const cache = {};
function setText(id, v) { if (cache[id] !== v) { cache[id] = v; $(id).textContent = v; } }
function setBar(id, v) {
  const k = id + 'w'; const w = Math.round(Math.max(0, Math.min(100, v)));
  if (cache[k] !== w) { cache[k] = w; const el = $(id); el.style.width = w + '%'; el.style.background = w < 20 ? '#ff453a' : w < 45 ? '#ffb300' : '#4cd964'; }
}
export function updateHUD(S, hour, street) {
  setText('hudName', `${S.name} ${S.surname} ${'★'.repeat(S.wanted || 0)}`);
  setText('hudCash', `₼ ${fmt(S.cash)}`); setText('hudBank', `🏦 ${fmt(S.bank)}`);
  setBar('bHealth', S.health); setBar('bHunger', S.hunger); setBar('bThirst', S.thirst); setBar('bEnergy', S.energy);
  const hh = Math.floor(hour), mm = Math.floor((hour - hh) * 60);
  setText('clock', `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
  setText('street', street || '—');
}
export function setSpeedo(on, kmh, fuelPct) {
  show('speedo', on); if (!on) return;
  setText('kmh', String(Math.round(kmh)));
  const el = $('bFuel'); el.style.width = Math.round(fuelPct) + '%';
}
export function setJobBanner(text) { const j = $('job'); if (!text) { j.classList.add('hidden'); return; } j.classList.remove('hidden'); if (cache.job !== text) { cache.job = text; j.textContent = t(text); } }

// ---------- expanded map ----------
export function drawLargeMap(cv, world, px, pz, target, pois, zoom = 1) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height;
  const scale = Math.min(W / 900, H / 1100) * zoom;
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#1b5f86'; g.fillRect(0, 0, W, H);
  g.save();
  g.translate(W / 2 - px * scale, H / 2 - pz * scale);
  g.scale(scale, scale);
  g.fillStyle = '#4a5a3a';
  g.fillRect(-400, 133, 800, 500); g.fillRect(-400, -146, 267, 300); g.fillRect(133, -146, 300, 300);
  g.fillStyle = '#c9bd9f'; g.fillRect(-134, -146, 268, 22);
  for (const b of world.rects.blocks) {
    g.fillStyle = (b.cx === 0 && b.cz === -78) ? '#cdbf9f' : '#8a8f86';
    g.fillRect(b.cx - 32, b.cz - 32, 64, 64);
  }
  g.fillStyle = '#b8ad90';
  for (const b of world.rects.buildings) g.fillRect(b.cx - b.w / 2, b.cz - b.d / 2, b.w, b.d);
  for (const p of pois) {
    g.fillStyle = '#' + p.color.toString(16).padStart(6, '0');
    g.beginPath(); g.arc(p.x, p.z, 3.8 / scale * Math.min(scale, 1), 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 1.2 / scale; g.stroke();
  }
  if (target) {
    g.fillStyle = '#ffd400'; g.strokeStyle = '#111'; g.lineWidth = 1.5 / scale;
    g.beginPath(); g.arc(target.x, target.z, 6 / scale, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  g.fillStyle = '#fff'; g.strokeStyle = '#087fa5'; g.lineWidth = 2 / scale;
  g.beginPath(); g.arc(px, pz, 6 / scale, 0, Math.PI * 2); g.fill(); g.stroke();
  g.restore();
}

// ---------- minimap ----------
const mm = { ctx: null };
export function drawMinimap(world, px, pz, yaw, headingP, target, pois) {
  const cv = $('minimap'); if (!mm.ctx) mm.ctx = cv.getContext('2d');
  const g = mm.ctx, S = cv.width, C = S / 2, scale = S / 150;   // 75m radius
  g.save(); g.clearRect(0, 0, S, S);
  g.beginPath(); g.arc(C, C, C - 2, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#3b3f48'; g.fillRect(0, 0, S, S);
  g.translate(C, C); g.rotate(yaw); g.scale(scale, scale); g.translate(-px, -pz);
  // sea
  g.fillStyle = '#1b5f86'; g.fillRect(-400, -600, 800, 454);
  g.fillStyle = '#4a5a3a'; g.fillRect(-400, 133, 800, 300); g.fillRect(-400, -146, 267, 300); g.fillRect(133, -146, 300, 300);
  // promenade
  g.fillStyle = '#c9bd9f'; g.fillRect(-134, -146, 268, 22);
  for (const b of world.rects.blocks) { g.fillStyle = (b.cx === 0 && b.cz === -78) ? '#cdbf9f' : '#8a8f86'; g.fillRect(b.cx - 32, b.cz - 32, 64, 64); }
  g.fillStyle = '#b8ad90';
  for (const b of world.rects.buildings) g.fillRect(b.cx - b.w / 2, b.cz - b.d / 2, b.w, b.d);
  // pois
  g.font = 'bold 9px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const p of pois) {
    g.save(); g.translate(p.x, p.z); g.rotate(-yaw); g.scale(1 / scale * 2.6, 1 / scale * 2.6);
    g.fillStyle = '#' + p.color.toString(16).padStart(6, '0'); g.beginPath(); g.arc(0, 0, 4.2, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 0.8; g.stroke(); g.restore();
  }
  g.restore();
  // target
  if (target) {
    const dx = target.x - px, dz = target.z - pz;
    const sx = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) * scale, sy = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) * scale;
    const d = Math.hypot(sx, sy), lim = C - 12, k = d > lim ? lim / d : 1;
    g.fillStyle = '#ffd400'; g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); g.arc(C + sx * k, C + sy * k, 7, 0, 7); g.fill(); g.stroke();
  }
  // player arrow
  const fx = Math.sin(headingP), fz = Math.cos(headingP);
  const sx = fx * Math.cos(yaw) - fz * Math.sin(yaw), sy = fx * Math.sin(yaw) + fz * Math.cos(yaw);
  g.save(); g.translate(C, C); g.rotate(Math.atan2(sx, -sy));
  g.fillStyle = '#fff'; g.strokeStyle = '#0a8fb3'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -11); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.fill(); g.stroke(); g.restore();
}
