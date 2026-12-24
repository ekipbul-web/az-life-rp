import * as THREE from 'three';
import { makeSign } from './assets.js';

/*
 * Prosedural geyim / saç / üniforma qurucusu.
 * Bütün ölçülər man.glb skeletinin "rest" (T-pose) vəziyyətindəki metrlərlə verilib
 * (Hips y=0.965, Neck y=1.472, Head y=1.575, baş təpəsi y≈1.78, çiyin x=±0.186).
 * Vizual düzəliş lazım olarsa, aşağıdakı sabitləri dəyişmək kifayətdir.
 */

export const UNIFORMS = {
  police: { label: 'POLİS', accent: '#9fb4d0', back: '#0b1424',
    male: { shirt: 0x17243a, pants: 0x111722, jacket: true }, female: { shirt: 0x1a2a44, pants: 0x121a28, jacket: true } },
  ems: { label: 'EMS', accent: '#ff7a1a', back: '#0e2a47',
    male: { shirt: 0xe9eff4, pants: 0x1b2d42, jacket: false }, female: { shirt: 0xeef3f7, pants: 0x1d3046, jacket: false } },
  news: { label: 'PRESS', accent: '#f1cf7a', back: '#6d1020',
    male: { shirt: 0x101b2c, pants: 0x171d29, jacket: true }, female: { shirt: 0xb3202e, pants: 0x15161b, jacket: true } }
};

export const FEMALE_SCALE = 0.96;

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.04, ...o });

export function buildOutfit(ch, look, hairRGB) {
  const female = look.gender === 'female';
  const uni = look.uniform && UNIFORMS[look.uniform] ? look.uniform : null;
  const def = uni ? UNIFORMS[uni][female ? 'female' : 'male'] : null;
  const jacket = def ? def.jacket : !!look.jacket;
  const shirtColor = def ? def.shirt : look.shirt;
  const pantsColor = def ? def.pants : look.pants;

  const shirt = std(shirtColor);
  const pants = std(pantsColor, { roughness: 0.9 });
  const shoes = std(uni ? 0x0d0d10 : look.shoes, { roughness: 0.55 });
  const seg = (a, b, rA, rB, mat, o = {}) => ch._seg(a, b, rA, rB, mat, o);

  // ---------- baza geyim ----------
  const k = female ? 0.93 : 1; // qadınlarda bir qədər nazik üzvlər
  const torso = female ? { sx: 1.1, sz: 0.74, r: 0.168, r2: 0.172 } : { sx: 1.18, sz: 0.76, r: 0.178, r2: 0.182 };
  seg('Hips', 'Neck', torso.r, torso.r2, shirt, { ext0: jacket ? 0.1 : 0.03, ext1: -0.03, sx: torso.sx, sz: torso.sz });
  seg('Spine', 'Hips', female ? 0.19 : 0.19, female ? 0.2 : 0.2, pants, { ext1: jacket ? 0.0 : 0.13, ext0: -0.04, sx: female ? 1.24 : 1.08, sz: female ? 0.82 : 0.78 });
  for (const S of ['Left', 'Right']) {
    seg(`${S}Shoulder`, `${S}Arm`, 0.058 * k, 0.066 * k, shirt, { ext1: 0.01 });
    seg(`${S}Arm`, `${S}ForeArm`, 0.064 * k, 0.056 * k, shirt, { ext0: 0.02, ext1: jacket ? 0.0 : -0.12 });
    if (jacket) seg(`${S}ForeArm`, `${S}Hand`, 0.056 * k, 0.048 * k, shirt, { ext1: -0.07 });
    ch._sphere(`${S}Arm`, 0.072 * k, shirt);
    seg(`${S}UpLeg`, `${S}Leg`, (female ? 0.104 : 0.108), 0.078, pants, { ext0: 0.03 });
    seg(`${S}Leg`, `${S}Foot`, 0.079, 0.064, pants, { ext1: -0.035 });
    seg(`${S}Foot`, `${S}Toe_End`, 0.055, 0.047, shoes, { ext0: 0.045, ext1: 0.035 });
  }
  if (female) {
    for (const x of [-0.055, 0.055]) ch._mesh('Spine2', new THREE.SphereGeometry(0.062, 14, 10), shirt, [x, 0.012, 0.083], null, [1, 0.95, 0.9]);
  }

  // ---------- saç ----------
  buildHair(ch, look, hairRGB);

  // ---------- aksesuarlar ----------
  const black = std(0x101216, { roughness: 0.5 });
  if (look.glasses !== 'none') {
    const lens = std(look.glasses === 'sun' ? 0x05070a : 0xbfe6ff, { roughness: 0.15, metalness: 0.4, transparent: true, opacity: look.glasses === 'sun' ? 0.95 : 0.35 });
    for (const x of [-0.033, 0.033]) ch._box('Head', [0.045, 0.028, 0.006], lens, [x, 0.103, 0.108]);
    ch._box('Head', [0.022, 0.005, 0.006], black, [0, 0.11, 0.11]);
  }
  if (look.beard && !female) ch._box('Head', [0.085, 0.045, 0.025], std(new THREE.Color().setRGB(...hairRGB)), [0, 0.025, 0.085]);
  if (look.hat !== 'none' && !uni) {
    const felt = std(look.pants, { roughness: 0.9 });
    ch._mesh('Head', new THREE.SphereGeometry(0.11, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), felt, [0, 0.163, -0.008], null, [1, look.hat === 'beanie' ? 1 : 0.7, 1.1]);
    if (look.hat === 'cap') ch._box('Head', [0.13, 0.008, 0.08], felt, [0, 0.168, 0.135]);
    if (look.hat === 'fedora') ch._mesh('Head', new THREE.CylinderGeometry(0.165, 0.165, 0.008, 24), felt, [0, 0.165, -0.008]);
  }

  // ---------- üniforma detalları ----------
  if (!uni) return;
  const dark = std(0x090d14, { roughness: 0.72 });
  const silver = std(0xc7d0dc, { metalness: 0.72, roughness: 0.28 });
  const gold = std(0xc6a45b, { metalness: 0.58, roughness: 0.32 });
  const white = std(0xe8edf2, { roughness: 0.75 });
  const red = std(0xc62828, { roughness: 0.7 });
  const navy = std(0x172b42, { roughness: 0.8 });
  const U = UNIFORMS[uni];

  // arxa yazı lövhəsi (POLİS / EMS / PRESS)
  const backMat = new THREE.MeshStandardMaterial({ map: makeSign(U.label, '', U.back, U.accent), roughness: 0.8 });
  ch._mesh('Spine2', new THREE.PlaneGeometry(0.25, 0.0625), backMat, [0, 0.07, -0.162], [0, Math.PI, 0]);

  if (uni === 'police') {
    const patch = std(0x244b79, { roughness: 0.8 });
    ch._box('Spine', [0.37, 0.045, 0.2], dark, [0, -0.02, 0.0]);                 // kəmər
    ch._box('Spine', [0.055, 0.055, 0.025], silver, [0, -0.015, 0.105]);          // toqqa
    ch._box('Spine', [0.07, 0.1, 0.06], dark, [0.16, -0.03, 0.03]);               // dəstə
    ch._box('Spine', [0.045, 0.085, 0.05], dark, [-0.16, -0.03, 0.03]);           // rasiya cibi
    ch._box('Spine2', [0.055, 0.075, 0.018], silver, [-0.105, 0.04, 0.105]);      // nişan
    ch._box('Spine2', [0.10, 0.05, 0.018], patch, [0.105, 0.04, 0.105]);          // ad lövhəsi
    ch._box('Spine2', [0.03, 0.06, 0.03], dark, [-0.13, 0.17, 0.05]);             // çiyin rasiyası
    for (const side of ['Left', 'Right']) seg(`${side}Shoulder`, 'Neck', 0.014, 0.009, silver, { ext0: 0.02, ext1: -0.035 });
    // taktiki jilet, qabura və əlcəklər
    ch._box('Spine2', [0.31, 0.16, 0.23], std(0x0c1018, { roughness: 0.95 }), [0, -0.05, -0.005]);
    for (const x of [-0.08, 0, 0.08]) ch._box('Spine2', [0.055, 0.065, 0.025], dark, [x, -0.1, 0.12]);
    ch._box('RightUpLeg', [0.05, 0.15, 0.09], dark, [-0.1, -0.16, 0]);
    for (const h of ['LeftHand', 'RightHand']) ch._sphere(h, 0.042, dark);
    // furajka
    ch._mesh('Head', new THREE.CylinderGeometry(0.104, 0.112, 0.075, 22), dark, [0, 0.205, 0.0]);
    ch._mesh('Head', new THREE.CylinderGeometry(0.118, 0.106, 0.03, 22), dark, [0, 0.24, 0.006]);
    ch._mesh('Head', new THREE.BoxGeometry(0.15, 0.008, 0.07), dark, [0, 0.172, 0.118], [0.18, 0, 0]);
    ch._mesh('Head', new THREE.BoxGeometry(0.03, 0.034, 0.012), silver, [0, 0.215, 0.114]);
  }

  if (uni === 'ems') {
    const hiVis = std(0xff7a1a, { roughness: 0.55, emissive: 0x331400, emissiveIntensity: 0.6 });
    ch._ring('Spine2', -0.02, 0.188, torso.sx, torso.sz, hiVis);                  // əks etdirən zolaqlar
    ch._ring('Spine', 0.0, 0.188, torso.sx, torso.sz, hiVis);
    ch._ring('Spine2', -0.02, 0.19, torso.sx, torso.sz, silver, 0.008);
    ch._box('Spine2', [0.075, 0.075, 0.02], white, [-0.105, 0.075, 0.108]);       // qırmızı xaç yaması
    ch._box('Spine2', [0.016, 0.055, 0.022], red, [-0.105, 0.075, 0.109]);
    ch._box('Spine2', [0.055, 0.016, 0.022], red, [-0.105, 0.075, 0.109]);
    ch._box('Spine2', [0.075, 0.045, 0.018], navy, [0.105, 0.075, 0.106]);        // ad lövhəsi
    ch._box('Spine', [0.37, 0.045, 0.2], dark, [0, -0.02, 0.0]);                  // kəmər
    ch._box('Spine', [0.06, 0.1, 0.08], navy, [0.17, -0.06, 0.02]);               // dərman çantası
    ch._box('Spine', [0.045, 0.085, 0.05], dark, [-0.16, -0.03, 0.03]);           // rasiya
    ch._box('Spine2', [0.035, 0.065, 0.025], dark, [-0.14, 0.16, 0.05]);
    for (const side of ['Left', 'Right']) {                                       // çiyin paqonları
      seg(`${side}Shoulder`, 'Neck', 0.016, 0.01, navy, { ext0: 0.02, ext1: -0.035 });
    }
    ch._box('Spine2', [0.24, 0.27, 0.11], red, [0, -0.04, -0.23]);                // tibbi bel çantası
    ch._box('Spine2', [0.1, 0.03, 0.01], white, [0, -0.07, -0.29]);
    for (const h of ['LeftHand', 'RightHand']) ch._sphere(h, 0.04, std(0x3b82f6));
    // stetoskop
    const tube = std(0x1b1f27, { roughness: 0.5 });
    ch._mesh('Neck', new THREE.TorusGeometry(0.072, 0.008, 8, 22), tube, [0, -0.025, 0.0], [Math.PI / 2, 0, 0]);
    ch._mesh('Spine2', new THREE.CylinderGeometry(0.006, 0.006, 0.16, 6), tube, [0.03, 0.12, 0.12], [0, 0, -0.18]);
    ch._mesh('Spine2', new THREE.CylinderGeometry(0.006, 0.006, 0.16, 6), tube, [-0.03, 0.12, 0.12], [0, 0, 0.18]);
    ch._mesh('Spine2', new THREE.CylinderGeometry(0.022, 0.022, 0.012, 14), silver, [0, 0.04, 0.125], [Math.PI / 2, 0, 0]);
  }

  if (uni === 'news') {
    const tie = std(0x8f1d32, { roughness: 0.62 });
    if (!female) {
      seg('Spine', 'Neck', 0.026, 0.012, white, { ext0: -0.012, ext1: -0.02, sx: 0.38, sz: 0.2 });
      seg('Spine', 'Neck', 0.018, 0.009, tie, { ext0: -0.025, ext1: -0.045, sx: 0.62, sz: 0.32 });
    } else {
      const top = std(0x14141a, { roughness: 0.8 });                              // blazerin altında qara üst
      seg('Spine', 'Neck', 0.07, 0.05, top, { ext0: -0.02, ext1: -0.04, sx: 0.6, sz: 0.28 });
    }
    for (const side of ['Left', 'Right']) seg(`${side}Shoulder`, 'Neck', 0.018, 0.008, gold, { ext0: 0.025, ext1: -0.035 });
    ch._box('Spine2', [0.045, 0.065, 0.018], gold, [0.105, 0.075, 0.108]);        // mətbuat nişanı
    ch._box('Spine2', [0.026, 0.038, 0.012], white, [-0.105, 0.075, 0.108]);
    // press lanyard + kart
    const lan = std(0xe0b84a, { roughness: 0.6 });
    ch._mesh('Neck', new THREE.TorusGeometry(0.07, 0.005, 6, 22), lan, [0, -0.03, 0.01], [Math.PI / 2, 0, 0]);
    ch._box('Spine2', [0.05, 0.07, 0.008], white, [0, 0.0, 0.13]);
    ch._box('Spine2', [0.05, 0.016, 0.01], std(0xb3202e), [0, 0.027, 0.132]);
    // əl mikrofonu (sağ əl, qol aşağı olanda aşağı baxır)
    const s = -1; // Right tərəf: rest vəziyyətində x mənfi
    const micDark = std(0x1d1f26, { roughness: 0.4, metalness: 0.5 });
    const foam = std(0xd9253a, { roughness: 0.9 });
    ch._mesh('RightHand', new THREE.CylinderGeometry(0.013, 0.016, 0.15, 10), micDark, [s * 0.07, -0.005, 0.015], [0, 0, Math.PI / 2]);
    ch._mesh('RightHand', new THREE.SphereGeometry(0.032, 14, 10), foam, [s * 0.16, -0.005, 0.015]);
    ch._mesh('RightHand', new THREE.CylinderGeometry(0.0335, 0.0335, 0.012, 14), gold, [s * 0.139, -0.005, 0.015], [0, 0, Math.PI / 2]);
  }
}

function buildHair(ch, look, rgb) {
  const female = look.gender === 'female';
  // man.glb-dakı hazır qısa saç yalnız kişi üçün göstərilir.
  ch.setManHairVisible(!female);
  if (!female) return;
  const mat = std(0x000000, { roughness: 0.55, metalness: 0.08 });
  mat.color.setRGB(rgb[0], rgb[1], rgb[2]);
  const style = look.hairStyle || 'long';
  const H = (geo, pos, rot, scale) => ch._mesh('Head', geo, mat, pos, rot, scale);
  // kəllə örtüyü: ön hissə alın xəttindən yuxarıda, arxa hissə boyuna qədər
  H(new THREE.SphereGeometry(1, 22, 14, 0, Math.PI * 2, 0, 1.5), [0, 0.1, -0.012], [-0.28, 0, 0], [0.098, 0.117, 0.114]);
  const cap = (r, l) => new THREE.CapsuleGeometry(r, l, 4, 12);
  if (style === 'long') {
    H(cap(0.072, 0.2), [0, -0.06, -0.082], null, [1.15, 1, 0.5]);
    for (const x of [-1, 1]) H(cap(0.03, 0.1), [x * 0.086, 0.0, -0.02], [0, 0, x * 0.05]);
  } else if (style === 'bob') {
    H(cap(0.076, 0.06), [0, 0.03, -0.072], null, [1.28, 1, 0.62]);
    for (const x of [-1, 1]) H(cap(0.04, 0.05), [x * 0.089, 0.045, -0.015]);
  } else if (style === 'ponytail') {
    H(new THREE.SphereGeometry(0.03, 10, 8), [0, 0.09, -0.108]);
    H(cap(0.03, 0.17), [0, -0.025, -0.135], [0.5, 0, 0], [1, 1, 0.9]);
  } else if (style === 'bun') {
    H(new THREE.SphereGeometry(0.055, 14, 10), [0, 0.19, -0.085]);
  }
}
