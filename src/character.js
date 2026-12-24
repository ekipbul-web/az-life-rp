import { applyPose, POSES } from './poses.js';
import * as THREE from 'three';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { models } from './assets.js';
import { buildOutfit, FEMALE_SCALE } from './outfit.js';

export const SKINS = [[0.72, 0.46, 0.34], [0.5, 0.29, 0.19], [0.38, 0.2, 0.12], [0.32314, 0.15593, 0.09084]];
export const HAIRS = [[0.012, 0.0097, 0.008], [0.05, 0.025, 0.012], [0.16, 0.07, 0.025], [0.32, 0.32, 0.32]];
export const SHIRTS = ['#e8e8e8', '#1e3a8a', '#b91c1c', '#15803d', '#111827', '#f59e0b', '#7c3aed', '#0e7490', '#db2777', '#78716c', '#0f766e', '#facc15'];
export const PANTS = ['#1f2937', '#374151', '#1e3a8a', '#6b4f2a', '#111111', '#4b5d3a', '#9ca3af', '#7f1d1d', '#c2b280'];
export const HAIR_STYLES = [['long', 'Uzun'], ['bob', 'Kare'], ['ponytail', 'Quyruq'], ['bun', 'Topuz']];
const HEX = /^#[0-9a-f]{6}$/i;
const UNIFORM_KEYS = ['police', 'ems', 'news'];

/** Serverdən və ya yaddaşdan gələn istənilən "look"u təhlükəsiz formaya salır (çökmənin qarşısı). */
export function normalizeLook(look) {
  const l = look && typeof look === 'object' ? look : {};
  const gender = l.gender === 'female' ? 'female' : 'male';
  const idx = (v, n) => Math.max(0, Math.min(n - 1, Math.trunc(Number(v)) || 0));
  return {
    gender, skin: idx(l.skin, SKINS.length), hair: idx(l.hair, HAIRS.length),
    hairStyle: gender === 'female' ? (HAIR_STYLES.some(([k]) => k === l.hairStyle) ? l.hairStyle : 'long') : 'short',
    shirt: HEX.test(l.shirt) ? l.shirt : SHIRTS[1], pants: HEX.test(l.pants) ? l.pants : PANTS[0],
    jacket: !!l.jacket, hat: ['cap', 'beanie', 'fedora'].includes(l.hat) ? l.hat : 'none', glasses: ['sun', 'clear'].includes(l.glasses) ? l.glasses : 'none',
    beard: !!l.beard, shoes: HEX.test(l.shoes) ? l.shoes : '#15151a', uniform: UNIFORM_KEYS.includes(l.uniform) ? l.uniform : null
  };
}

export function randomLook() {
  const p = (a) => a[Math.floor(Math.random() * a.length)];
  const female = Math.random() < 0.45;
  return normalizeLook({ gender: female ? 'female' : 'male', skin: Math.floor(Math.random() * SKINS.length), hair: Math.floor(Math.random() * HAIRS.length), hairStyle: p(HAIR_STYLES)[0], shirt: p(SHIRTS), pants: p(PANTS), jacket: Math.random() < 0.35 });
}

const Y = new THREE.Vector3(0, 1, 0);

export class Character {
  constructor(look) {
    this.root = skClone(models.man.scene);
    this.manHair = [];
    this.root.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.frustumCulled = false; o.castShadow = true; o.receiveShadow = false;
        o.material = o.material.clone();
        if (o.material.name === 'Hair_Black') this.manHair.push(o);
      }
    });
    this.root.updateMatrixWorld(true);
    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = {};
    for (const c of models.man.animations) this.actions[c.name] = this.mixer.clipAction(c);
    this.actions.Wave.setLoop(THREE.LoopOnce, 1); this.actions.Wave.clampWhenFinished = true;
    this.current = null; this.waving = 0;
    this.clothes = [];
    this.bones = {};
    this.root.traverse((o) => { if (o.isBone) this.bones[o.name] = o; });
    this.setLook(look || randomLook());
    this.play('Idle');
  }

  setManHairVisible(v) { for (const m of this.manHair) m.visible = v; }

  setLook(rawLook) {
    const look = normalizeLook(rawLook);
    this.look = look;
    this.root.traverse((o) => {
      if (!o.material) return;
      const n = o.material.name;
      if (n === 'Skin_T4') o.material.color.setRGB(...SKINS[look.skin]);
      if (n === 'Hair_Black') o.material.color.setRGB(...HAIRS[look.hair]);
    });
    // Əvvəlki geyimi təmizlə (həndəsə + material).
    const oldMaterials = new Set(this.clothes.map((m) => m.material));
    for (const m of this.clothes) { m.parent && m.parent.remove(m); m.geometry.dispose(); }
    for (const material of oldMaterials) { material.map && material.map.dispose(); material.dispose(); }
    this.clothes.length = 0;

    // Geyim "rest" pozada və dünya başlanğıcında qurulur; sonra oyunçunun mövqeyi bərpa olunur
    // (əvvəl root sıfırlanırdı və qarderobu açan oyunçu xəritənin (0,0) nöqtəsinə atılırdı).
    const keepPos = this.root.position.clone(), keepRot = this.root.rotation.clone(), keepScale = this.root.scale.clone();
    this.root.position.set(0, 0, 0); this.root.rotation.set(0, 0, 0); this.root.scale.set(1, 1, 1);
    const prevT = this.mixer.time;
    this.mixer.stopAllAction();
    this.root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); });
    this.root.updateMatrixWorld(true);
    buildOutfit(this, look, HAIRS[look.hair]);
    this.root.position.copy(keepPos); this.root.rotation.copy(keepRot);
    this.root.scale.setScalar(look.gender === 'female' ? FEMALE_SCALE : 1);
    this.mixer.setTime(prevT);
    if (this.current) this.actions[this.current].reset().play();
  }

  /** Üniforma yalnız `look.uniform` sahəsidir; mülki geyim seçimləri dəyişmir. */
  applyUniform(uniform) { this.setLook({ ...this.look, uniform: uniform || null }); }

  _attach(bone, mesh) {
    const a = this.bones[bone]; if (!a) { mesh.geometry.dispose(); return null; }
    mesh.castShadow = true; a.add(mesh); this.clothes.push(mesh); return mesh;
  }
  _mesh(bone, geometry, mat, pos = [0, 0, 0], rot = null, scale = null) {
    const m = new THREE.Mesh(geometry, mat);
    m.position.set(...pos); if (rot) m.rotation.set(...rot); if (scale) m.scale.set(...scale);
    return this._attach(bone, m);
  }
  _box(bone, size, mat, offset = [0, 0, 0]) { return this._mesh(bone, new THREE.BoxGeometry(...size), mat, offset); }
  _sphere(bone, r, mat) { return this._mesh(bone, new THREE.SphereGeometry(r, 20, 16), mat); }
  _ring(bone, y, r, sx, sz, mat, h = 0.035) { return this._mesh(bone, new THREE.CylinderGeometry(r, r, h, 20), mat, [0, y, 0], null, [sx, 1, sz]); }
  _seg(boneA, boneB, rA, rB, mat, o) {
    const a = this.bones[boneA], b = this.bones[boneB];
    if (!a || !b) return;
    const pa = a.getWorldPosition(new THREE.Vector3()), pb = b.getWorldPosition(new THREE.Vector3());
    const dir = pb.clone().sub(pa).normalize();
    pa.addScaledVector(dir, -(o.ext0 || 0)); pb.addScaledVector(dir, (o.ext1 || 0));
    const L = pa.distanceTo(pb); if (L < 0.01) return;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rB, rA, L, 20, 1), mat);
    const mid = pa.clone().add(pb).multiplyScalar(0.5);
    const la = a.worldToLocal(pa.clone()), lb = a.worldToLocal(pb.clone());
    m.position.copy(a.worldToLocal(mid));
    m.quaternion.setFromUnitVectors(Y, lb.sub(la).normalize());
    if (o.sx) m.scale.set(o.sx, 1, o.sz || 1);
    this._attach(boneA, m);
  }

  play(name, fade = 0.2, timeScale = 1) {
    const next = this.actions[name]; if (!next) return;
    if (this.current === name) { next.timeScale = timeScale; return; }
    const prev = this.current ? this.actions[this.current] : null;
    next.reset(); next.timeScale = timeScale; next.enabled = true; next.setEffectiveWeight(1); next.play();
    if (prev) prev.crossFadeTo(next, fade, false);
    this.current = name;
  }
  locomote(speed) {
    if (speed >= 0.2) this.pose = null;
    if (this.waving > 0 && speed < 0.2) return;
    if (this.waving > 0) this.waving = 0;
    if (speed < 0.2) this.play('Idle');
    else if (speed < 3) this.play('Walk', 0.15, Math.max(0.6, speed / 1.5));
    else this.play('Run', 0.15, Math.max(0.7, speed / 4.2));
  }
  setPose(name) { this.pose = POSES.includes(name) ? name : null; this.waving = 0; this.play('Idle'); }
  wave() { this.pose = null; this.play('Wave', 0.15); this.actions.Wave.reset().play(); this.waving = 2.6; }
  update(dt) {
    // Əvvəlki kadrın pozasını geri qaytar ki, fırlanmalar toplanmasın.
    for (const [bone, q, p] of (this.posed || []).reverse()) { bone.quaternion.copy(q); bone.position.copy(p); }
    this.posed = null;
    this.mixer.update(dt);
    if (this.pose) this.posed = applyPose(this, (this.poseTime = (this.poseTime || 0) + dt));
    if (this.waving > 0) { this.waving -= dt; if (this.waving <= 0) this.play('Idle'); }
  }
  dispose() {
    // Geometriya models.man ilə paylaşılır (silinməməlidir); yalnız klonlanmış materiallar və geyim təmizlənir.
    for (const m of this.clothes) { m.geometry.dispose(); m.material.map && m.material.map.dispose(); m.material.dispose(); }
    this.clothes.length = 0;
    this.root.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && o.material && !Array.isArray(o.material)) o.material.dispose(); });
  }
}
