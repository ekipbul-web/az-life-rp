import * as THREE from 'three';
import { t } from './locale.js';
import { Character, randomLook } from './character.js';
import { Car, wrap } from './vehicles.js';
import { R } from './world.js';
import { makeBubble } from './assets.js';

// ---------- speech bubbles (sprites) ----------
const bubbles = [];
export function addBubble(parent, text, color = '#ffffff', y = 2.35, life = 5) {
  for (let i = bubbles.length - 1; i >= 0; i--) if (bubbles[i].parent === parent) { removeBubble(i); }
  const { texture, aspect } = makeBubble(t(text), color);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false }));
  sp.scale.set(3.6, 3.6 / aspect, 1); sp.position.set(0, y + 0.9, 0); sp.renderOrder = 20;
  parent.add(sp); bubbles.push({ sp, parent, t: life });
}
function removeBubble(i) { const b = bubbles[i]; b.parent.remove(b.sp); b.sp.material.map.dispose(); b.sp.material.dispose(); bubbles.splice(i, 1); }
export function updateBubbles(dt) { for (let i = bubbles.length - 1; i >= 0; i--) { bubbles[i].t -= dt; if (bubbles[i].t <= 0) removeBubble(i); } }

export const PED_LINES = [
  'Salam! Necəsən?', 'Bu gün hava çox gözəldir.', 'Bakıda tıxac həmişə çoxdur.', 'Çay içməyə gedirəm.', 'Sağ ol, qardaş!',
  'Bir dəqiqə, tələsirəm.', 'Dənizkənarı bulvara getmək istəyirəm.', 'Yeni maşın almısan? Təbrik edirəm!', 'Marketdə çörək təzə idi.',
  'Allah amanında!', 'Xoş gördük!', 'Bu şəhəri çox sevirəm.',
].map(t);

// ---------- pedestrians ----------
export class Ped {
  constructor(scene, world, nodeIdx, nbrs) {
    this.world = world; this.nbrs = nbrs; this.i = nodeIdx;
    this.char = new Character(randomLook());
    const n = world.pedNodes[nodeIdx];
    this.root = this.char.root; this.root.position.set(n.x, world.groundHeight(n.x, n.z), n.z);
    scene.add(this.root);
    this.target = nodeIdx; this.wait = Math.random() * 3; this.speed = 1.3 + Math.random() * 0.3; this.heading = Math.random() * 6; this.talk = 0;
    this.active = true;
  }
  update(dt, playerPos) {
    const p = this.root.position;
    const d = Math.hypot(p.x - playerPos.x, p.z - playerPos.z);
    if (d > 110) { this.root.visible = false; return; }
    this.root.visible = true;
    let moving = false;
    if (this.talk > 0) this.talk -= dt;
    else if (this.wait > 0) this.wait -= dt;
    else {
      const t = this.world.pedNodes[this.target];
      const dx = t.x - p.x, dz = t.z - p.z, dist = Math.hypot(dx, dz);
      if (dist < 0.5) {
        this.i = this.target; const opts = this.nbrs[this.i]; this.target = opts[Math.floor(Math.random() * opts.length)];
        this.wait = Math.random() < 0.4 ? 1 + Math.random() * 4 : 0;
      } else {
        const want = Math.atan2(dx, dz); this.heading += wrap(want - this.heading) * Math.min(1, dt * 6);
        p.x += Math.sin(this.heading) * this.speed * dt; p.z += Math.cos(this.heading) * this.speed * dt; moving = true;
      }
    }
    p.y = this.world.groundHeight(p.x, p.z);
    this.root.rotation.y = this.heading;
    if (d < 70) { this.char.locomote(moving ? this.speed : 0); this.char.update(dt); }
  }
  face(pos) { this.heading = Math.atan2(pos.x - this.root.position.x, pos.z - this.root.position.z); this.root.rotation.y = this.heading; this.talk = 5; this.char.locomote(0); }
}

export function spawnPeds(scene, world, n = 14) {
  const nodes = world.pedNodes;
  const nbrs = nodes.map((a, i) => {
    const l = [];
    nodes.forEach((b, j) => { if (i === j) return; const d = Math.hypot(a.x - b.x, a.z - b.z); if ((a.b === b.b && d <= 17) || (a.b !== b.b && d <= 22)) l.push(j); });
    return l.length ? l : [i];
  });
  const peds = [];
  for (let k = 0; k < n; k++) peds.push(new Ped(scene, world, Math.floor(Math.random() * nodes.length), nbrs));
  return peds;
}

// ---------- traffic ----------
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export class AICar {
  constructor(scene, world, specId, i, j, di, dj) {
    this.world = world;
    this.car = new Car(specId, scene); this.car.ai = true;
    this.ti = i + di; this.tj = j + dj; this.di = di; this.dj = dj;
    const rx = -dj, rz = di;   // right vector of (di,dj) as (x,z)
    const x = R[i] + di * 12 + rx * 3.4, z = R[j] + dj * 12 + rz * 3.4;
    this.car.place(x, z, Math.atan2(di, dj));
    this.wp = null; this.stuck = 0;
  }
  update(dt, obstacles) {
    const c = this.car, p = c.pos, w = this.world;
    const f = { x: Math.sin(c.h), z: Math.cos(c.h) }, rt = { x: -f.z, z: f.x };
    const nx = R[this.ti], nz = R[this.tj];
    const dn = Math.hypot(nx - p.x, nz - p.z);
    if (!this.wp && dn < 14) {
      // pick next direction
      const opts = [];
      for (const [a, b] of DIRS) {
        if (a === -this.di && b === -this.dj) continue;
        const ni = this.ti + a, nj = this.tj + b;
        if (ni < 0 || ni > 3 || nj < 0 || nj > 3) continue;
        const wgt = (a === this.di && b === this.dj) ? 3 : 1; for (let k = 0; k < wgt; k++) opts.push([a, b]);
      }
      const [a, b] = opts.length ? opts[Math.floor(Math.random() * opts.length)] : [-this.di, -this.dj];
      // exit waypoint just after the junction in the new lane
      this.wp = { x: nx + a * 11 + (-b) * 3.4, z: nz + b * 11 + a * 3.4 };
      this.di = a; this.dj = b; this.ti += a; this.tj += b;
    }
    let tx, tz, fast = true;
    if (this.wp) {
      tx = this.wp.x; tz = this.wp.z; fast = false;
      if (Math.hypot(tx - p.x, tz - p.z) < 5) this.wp = null;
    } else {
      tx = R[this.ti] + (-this.dj) * 3.4; tz = R[this.tj] + this.di * 3.4;
      // steer onto lane centre line: aim a bit ahead along lane
      tx -= this.di * 14; tz -= this.dj * 14;
    }
    const want = Math.atan2(tx - p.x, tz - p.z);
    const err = wrap(want - c.h);
    let steer = Math.max(-1, Math.min(1, -err * 2.2 * (1 + Math.abs(c.speed) * 0.06)));
    let target = fast ? 12 : 5.5;
    if (Math.abs(err) > 0.5) target = Math.min(target, 4);
    // obstacles
    for (const o of obstacles) {
      if (o === c.pos) continue;
      const rx = o.x - p.x, rz = o.z - p.z; const fd = rx * f.x + rz * f.z, ld = rx * rt.x + rz * rt.z;
      if (fd > 0 && fd < 14 && Math.abs(ld) < 2.8) target = Math.min(target, Math.max(0, (fd - 5) * 1.1));
    }
    const thr = Math.max(-1, Math.min(1, (target - c.speed) * 0.6));
    w.__hitAI = false;
    c.update(dt, thr, steer, w, false);
    c.fuel = c.spec.tank;
    // unstuck
    if (target > 3 && Math.abs(c.speed) < 0.4) this.stuck += dt; else this.stuck = 0;
    if (this.stuck > 4) { this.stuck = 0; c.speed = 3; }
  }
}

export function spawnTraffic(scene, world, n = 6) {
  const list = [];
  const used = new Set();
  const ids = ['modern', 'wedge'];
  let guard = 0;
  while (list.length < n && guard++ < 80) {
    const i = Math.floor(Math.random() * 4), j = Math.floor(Math.random() * 4);
    const [di, dj] = DIRS[Math.floor(Math.random() * 4)];
    const ti = i + di, tj = j + dj;
    if (ti < 0 || ti > 3 || tj < 0 || tj > 3) continue;
    const key = `${i},${j},${di},${dj}`; if (used.has(key)) continue; used.add(key);
    list.push(new AICar(scene, world, ids[list.length % 2], i, j, di, dj));
  }
  return list;
}
