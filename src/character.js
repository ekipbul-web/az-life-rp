import * as THREE from 'three';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { models } from './assets.js';

export const SKINS = [[0.72, 0.46, 0.34], [0.5, 0.29, 0.19], [0.38, 0.2, 0.12], [0.32314, 0.15593, 0.09084]];
export const HAIRS = [[0.012, 0.0097, 0.008], [0.05, 0.025, 0.012], [0.16, 0.07, 0.025], [0.32, 0.32, 0.32]];
export const SHIRTS = ['#e8e8e8', '#1e3a8a', '#b91c1c', '#15803d', '#111827', '#f59e0b', '#7c3aed', '#0e7490'];
export const PANTS = ['#1f2937', '#374151', '#1e3a8a', '#6b4f2a', '#111111', '#4b5d3a'];

export function randomLook() {
  const p = (a) => a[Math.floor(Math.random() * a.length)];
  return { skin: Math.floor(Math.random() * SKINS.length), hair: Math.floor(Math.random() * HAIRS.length), shirt: p(SHIRTS), pants: p(PANTS), jacket: Math.random() < 0.35 };
}

const Y = new THREE.Vector3(0, 1, 0);

export class Character {
  constructor(look) {
    this.root = skClone(models.man.scene);
    this.root.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.frustumCulled = false; o.castShadow = true; o.receiveShadow = false;
        o.material = o.material.clone();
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

  setLook(look) {
    this.look = look;
    this.root.traverse((o) => {
      if (!o.material) return;
      const n = o.material.name;
      if (n === 'Skin_T4') o.material.color.setRGB(...SKINS[look.skin]);
      if (n === 'Hair_Black') o.material.color.setRGB(...HAIRS[look.hair]);
    });
    const oldMaterials = new Set(this.clothes.map((m) => m.material));
    for (const m of this.clothes) {
      m.parent && m.parent.remove(m);
      m.geometry.dispose();
    }
    // Wardrobe changes rebuild these meshes; dispose their shared materials too.
    for (const material of oldMaterials) material.dispose();
    this.clothes.length = 0;
    this.root.position.set(0, 0, 0); this.root.rotation.set(0, 0, 0); this.root.scale.set(1, 1, 1);
    // dress up in rest pose
    const prevT = this.mixer.time;
    this.mixer.stopAllAction();
    this.root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); });
    this.root.updateMatrixWorld(true);
    const newsUniform = look.uniform === 'news';
    const policeUniform = look.uniform === 'police';
    const emsUniform = look.uniform === 'ems';
    const shirtColor = newsUniform ? 0x101b2c : policeUniform ? 0x17243a : emsUniform ? 0xe7edf2 : look.shirt;
    const pantsColor = newsUniform ? 0x171d29 : policeUniform ? 0x111722 : emsUniform ? 0x263747 : look.pants;
    const shirt = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.78, metalness: 0.04 });
    const pants = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.9 });
    const tie = new THREE.MeshStandardMaterial({ color: 0x8f1d32, roughness: 0.62 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xc6a45b, metalness: 0.58, roughness: 0.32 });
    const white = new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.75 });
    const shoes = new THREE.MeshStandardMaterial({ color: 0x15151a, roughness: 0.6 });
    const seg = (a, b, rA, rB, mat, o = {}) => this._seg(a, b, rA, rB, mat, o);
    // torso + pelvis
    seg('Hips', 'Neck', 0.178, 0.182, shirt, { ext0: look.jacket ? 0.1 : 0.03, ext1: -0.03, sx: 1.18, sz: 0.76 });
    seg('Spine', 'Hips', 0.19, 0.2, pants, { ext1: look.jacket ? 0.0 : 0.13, ext0: -0.04, sx: 1.08, sz: 0.78 });
    for (const S of ['Left', 'Right']) {
      seg(`${S}Shoulder`, `${S}Arm`, 0.058, 0.066, shirt, { ext1: 0.01 });
      seg(`${S}Arm`, `${S}ForeArm`, 0.064, 0.056, shirt, { ext0: 0.02, ext1: look.jacket ? 0.0 : -0.12 });
      if (look.jacket) seg(`${S}ForeArm`, `${S}Hand`, 0.056, 0.048, shirt, { ext1: -0.07 });
      this._sphere(`${S}Arm`, 0.072, shirt);
      seg(`${S}UpLeg`, `${S}Leg`, 0.108, 0.078, pants, { ext0: 0.03 });
      seg(`${S}Leg`, `${S}Foot`, 0.079, 0.064, pants, { ext1: -0.035 });
      seg(`${S}Foot`, `${S}Toe_End`, 0.055, 0.047, shoes, { ext0: 0.045, ext1: 0.035 });
    }
    if (policeUniform) {
      // Clean navy patrol uniform with reflective shoulder piping, chest badge and duty belt.
      const belt = new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.72 });
      const silver = new THREE.MeshStandardMaterial({ color: 0xc7d0dc, metalness: 0.72, roughness: 0.28 });
      const patch = new THREE.MeshStandardMaterial({ color: 0x244b79, roughness: 0.8 });
      this._box('Spine', [0.36, 0.045, 0.19], belt, [0, -0.02, 0.0]);
      this._box('Spine', [0.055, 0.075, 0.018], silver, [-0.105, 0.13, 0.105]);
      this._box('Spine', [0.10, 0.055, 0.018], patch, [0.105, 0.13, 0.105]);
      this._box('Spine', [0.055, 0.055, 0.025], belt, [0.0, -0.015, 0.105]);
      for (const side of ['Left', 'Right']) seg(`${side}Shoulder`, 'Neck', 0.014, 0.009, silver, { ext0: 0.02, ext1: -0.035 });
    }
    if (emsUniform) {
      // EMS clinical uniform: light tunic, dark utility trousers and red medical insignia.
      const red = new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.7 });
      const navy = new THREE.MeshStandardMaterial({ color: 0x172b42, roughness: 0.8 });
      this._box('Spine', [0.10, 0.065, 0.02], red, [-0.105, 0.13, 0.105]);
      this._box('Spine', [0.075, 0.045, 0.018], navy, [0.105, 0.13, 0.105]);
      this._box('Spine', [0.035, 0.12, 0.02], red, [0, 0.02, 0.11]);
    }
    if (newsUniform) {
      // Tailored broadcast blazer details: shirt front, burgundy tie, gold press pin and shoulder trim.
      seg('Spine', 'Neck', 0.026, 0.012, white, { ext0: -0.012, ext1: -0.02, sx: 0.38, sz: 0.2 });
      seg('Spine', 'Neck', 0.018, 0.009, tie, { ext0: -0.025, ext1: -0.045, sx: 0.62, sz: 0.32 });
      for (const side of ['Left', 'Right']) {
        seg(`${side}Shoulder`, 'Neck', 0.018, 0.008, trim, { ext0: 0.025, ext1: -0.035 });
      }
      this._box('Spine', [0.045, 0.065, 0.018], trim, [0.105, 0.13, 0.105]);
      this._box('Spine', [0.026, 0.038, 0.012], white, [-0.105, 0.13, 0.105]);
      this._box('Spine', [0.07, 0.018, 0.018], trim, [0, 0.19, 0.105]);
    }
    this.mixer.setTime(prevT);
    if (this.current) this.actions[this.current].reset().play();
  }

  _seg(boneA, boneB, rA, rB, mat, o) {
    const a = this.bones[boneA], b = this.bones[boneB];
    if (!a || !b) return;
    const pa = a.getWorldPosition(new THREE.Vector3()), pb = b.getWorldPosition(new THREE.Vector3());
    const dir = pb.clone().sub(pa).normalize();
    pa.addScaledVector(dir, -(o.ext0 || 0)); pb.addScaledVector(dir, (o.ext1 || 0));
    const L = pa.distanceTo(pb); if (L < 0.01) return;
    const g = new THREE.CylinderGeometry(rB, rA, L, 14, 1);
    const m = new THREE.Mesh(g, mat);
    const mid = pa.clone().add(pb).multiplyScalar(0.5);
    const la = a.worldToLocal(pa.clone()), lb = a.worldToLocal(pb.clone());
    m.position.copy(a.worldToLocal(mid));
    m.quaternion.setFromUnitVectors(Y, lb.sub(la).normalize());
    if (o.sx) m.scale.set(o.sx, 1, o.sz || 1);
    m.castShadow = true; a.add(m); this.clothes.push(m);
  }
  _box(bone, size, mat, offset = [0, 0, 0]) {
    const a = this.bones[bone]; if (!a) return;
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    m.position.set(...offset); m.castShadow = true; a.add(m); this.clothes.push(m);
  }
  _sphere(bone, r, mat) {
    const a = this.bones[bone]; if (!a) return;
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), mat); m.castShadow = true; a.add(m); this.clothes.push(m);
  }

  applyUniform(uniform) {
    const next = { ...this.look, uniform: uniform || null };
    if (next.uniform === 'news') { next.shirt = '#101b2c'; next.pants = '#171d29'; next.jacket = true; }
    if (next.uniform === 'police') { next.shirt = '#17243a'; next.pants = '#111722'; next.jacket = true; }
    if (next.uniform === 'ems') { next.shirt = '#e7edf2'; next.pants = '#263747'; next.jacket = false; }
    this.setLook(next);
  }

  play(name, fade = 0.2, timeScale = 1) {
    const next = this.actions[name]; if (!next) return;
    if (this.current === name) { next.timeScale = timeScale; return; }
    const prev = this.current ? this.actions[this.current] : null;
    next.reset(); next.timeScale = timeScale; next.enabled = true; next.setEffectiveWeight(1); next.play();
    if (prev) prev.crossFadeTo(next, fade, false);
    this.current = name;
  }
  // speed in m/s
  locomote(speed) {
    if (this.waving > 0 && speed < 0.2) return;
    if (this.waving > 0) this.waving = 0;
    if (speed < 0.2) this.play('Idle');
    else if (speed < 3) this.play('Walk', 0.15, Math.max(0.6, speed / 1.5));
    else this.play('Run', 0.15, Math.max(0.7, speed / 4.2));
  }
  wave() { this.play('Wave', 0.15); this.actions.Wave.reset().play(); this.waving = 2.6; }
  update(dt) {
    this.mixer.update(dt);
    if (this.waving > 0) { this.waving -= dt; if (this.waving <= 0) this.play('Idle'); }
  }
}
