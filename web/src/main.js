import '@babylonjs/loaders/glTF';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { SceneLoader } from '@babylonjs/core/Loading/sceneLoader';
import { buildVisualOverhaul } from './visual-overhaul.js';


const API_URL = (import.meta.env.VITE_API_URL || 'https://az-life-rp-api.onrender.com').replace(/\/$/, '');
const WS_URL = API_URL.replace(/^http/, 'ws') + '/ws';

const canvas = document.querySelector('#game');
const statusEl = document.querySelector('#status');
const mapStatusEl = document.querySelector('#mapStatus');
const gameMenu = document.querySelector('#gameMenu');
const menuToggle = document.querySelector('#menuToggle');
function setGameMenu(open) {
  gameMenu.classList.toggle('hidden', !open);
  menuToggle.setAttribute('aria-expanded', String(open));
  menuToggle.textContent = open ? '✕ BAĞLA' : '☰ MENYU';
}
menuToggle.onclick = () => setGameMenu(gameMenu.classList.contains('hidden'));
document.querySelector('#menuClose').onclick = () => setGameMenu(false);
document.querySelectorAll('[data-tab]').forEach(tab => tab.onclick = () => {
  document.querySelectorAll('[data-tab]').forEach(item => item.classList.toggle('active', item === tab));
  document.querySelectorAll('.menu-section').forEach(section => section.classList.toggle('hidden', section.id !== tab.dataset.tab));
});
const actionToggle = document.querySelector('#actionToggle');
const actionButtons = document.querySelector('.actions');
actionToggle.onclick = () => {
  const open = actionButtons.classList.toggle('hidden') === false;
  actionToggle.setAttribute('aria-expanded', String(open));
  actionToggle.textContent = open ? 'BAĞLA' : 'AKSİYA';
};

const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || matchMedia('(pointer: coarse)').matches;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true, antialias: !isMobileDevice, adaptToDeviceRatio: true, powerPreference: 'high-performance' });
engine.setHardwareScalingLevel(isMobileDevice ? 1.35 : 1);
const scene = new Scene(engine);
scene.clearColor = new Color4(0.48, 0.68, 0.79, 1);
scene.ambientColor = new Color3(0.35, 0.35, 0.35);
scene.imageProcessingConfiguration.contrast = 1.12;
scene.imageProcessingConfiguration.exposure = 1.05;

const hemi = new HemisphericLight('Sky light', new Vector3(0, 1, 0), scene);
hemi.intensity = 0.82;
const sun = new DirectionalLight('Sun', new Vector3(-0.5, -1, 0.35), scene);
sun.position = new Vector3(35, 55, -30);
sun.intensity = 1.35;
sun.shadowMinZ = 1; sun.shadowMaxZ = 180;
scene.fogMode = Scene.FOGMODE_EXP2; scene.fogDensity = 0.0017; scene.fogColor = new Color3(0.48, 0.62, 0.68);
scene.imageProcessingConfiguration.toneMappingEnabled = true;
scene.imageProcessingConfiguration.toneMappingType = 1;
const shadowGenerator = new ShadowGenerator(1024, sun);
shadowGenerator.useBlurExponentialShadowMap = true; shadowGenerator.blurKernel = 24;
shadowGenerator.setDarkness(0.28);

function mat(name, color, roughness = 0.9) {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = new Color3(...color);
  m.specularColor = new Color3(0.12, 0.12, 0.12);
  m.roughness = roughness;
  return m;
}
const materials = {
  grass: mat('Grass', [0.20, 0.29, 0.22]), road: mat('Asphalt', [0.105, 0.12, 0.135]),
  pavement: mat('Pavement', [0.48, 0.48, 0.44]), white: mat('Road markings', [0.82, 0.81, 0.73]),
  blue: mat('Police blue', [0.20, 0.31, 0.42]), hospital: mat('Hospital', [0.68, 0.69, 0.65]),
  market: mat('Market', [0.55, 0.43, 0.29]), cafe: mat('Cafe', [0.43, 0.28, 0.20]),
  house: mat('Apartment', [0.53, 0.50, 0.43]), roof: mat('Roof', [0.17, 0.19, 0.20]),
  skin: mat('Skin', [0.67, 0.45, 0.31]), shirt: mat('Jacket', [0.055, 0.20, 0.31]),
  pants: mat('Trousers', [0.075, 0.085, 0.10]), shoes: mat('Shoes', [0.025, 0.03, 0.035]),
  leaves: mat('Leaves', [0.13, 0.29, 0.17]), trunk: mat('Tree bark', [0.25, 0.15, 0.085]),
  car: mat('Sedan paint', [0.055, 0.22, 0.38], 0.45), glass: mat('Glass', [0.12, 0.20, 0.24], 0.25),
  rubber: mat('Rubber', [0.025, 0.027, 0.03]), metal: mat('Metal', [0.48, 0.49, 0.48], 0.35)
};
function box(name, x, y, z, w, h, d, material, parent = null) {
  const mesh = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
  mesh.position.set(x, y, z); mesh.material = material;
  if (parent) mesh.parent = parent;
  return mesh;
}
function sphere(name, x, y, z, sx, sy, sz, material, parent = null) {
  const mesh = MeshBuilder.CreateSphere(name, { segments: 12, diameter: 1 }, scene);
  mesh.position.set(x, y, z); mesh.scaling.set(sx, sy, sz); mesh.material = material;
  if (parent) mesh.parent = parent;
  return mesh;
}
function cylinder(name, x, y, z, diameter, height, material, parent = null) {
  const mesh = MeshBuilder.CreateCylinder(name, { diameter, height, tessellation: 12 }, scene);
  mesh.position.set(x, y, z); mesh.material = material;
  if (parent) mesh.parent = parent;
  return mesh;
}

// Kompakt sosial RP məhəlləsi.
box('World ground', 0, -0.55, 0, 190, 1, 190, materials.grass);
box('Main avenue', 0, -0.02, 0, 190, 0.12, 13, materials.road);
box('Cross street', 0, -0.01, 0, 13, 0.13, 190, materials.road);
box('Central square', 0, 0.02, 0, 43, 0.18, 43, materials.pavement);
for (let i = -5; i <= 5; i++) {
  box('Lane dash', i * 8, 0.055, 0, 3.2, 0.025, 0.16, materials.white);
  box('Cross dash', 0, 0.06, i * 8, 0.16, 0.025, 3.2, materials.white);
}
const colliders = [];
function building(name, x, z, w, d, h, material) {
  box(name, x, h / 2, z, w, h, d, material);
  box(name + ' roof', x, h + 0.10, z, w + 0.35, 0.2, d + 0.35, materials.roof);
  box(name + ' door', x, 1.1, z - d / 2 - 0.04, Math.min(2.2, w * 0.2), 2.2, 0.12, materials.roof);
  for (let yy = 2.5; yy < h - 0.5; yy += 2.4) {
    for (let xx = -w / 2 + 2; xx < w / 2 - 1; xx += 3.2) {
      box(name + ' window', x + xx, yy, z - d / 2 - 0.065, 1.25, 1.05, 0.06, materials.glass);
    }
  }
  colliders.push({ minX: x - w / 2 - 0.8, maxX: x + w / 2 + 0.8, minZ: z - d / 2 - 0.8, maxZ: z + d / 2 + 0.8 });
}
building('POLİS BÖLMƏSİ', -20, -19, 18, 16, 8, materials.blue);
building('ŞƏHƏR XƏSTƏXANASI', 20, -19, 18, 16, 9, materials.hospital);
building('MARKET', -20, 20, 17, 14, 6, materials.market);
building('KAFE', 20, 20, 16, 14, 6, materials.cafe);
building('AVTOSERVİS', 44, 32, 18, 14, 7, materials.market);
building('YANACAQ MƏNTƏQƏSİ', -44, 32, 18, 14, 6, materials.market);
building('YAŞAYIŞ EVİ', -44, 0, 15, 24, 10, materials.house);
building('YAŞAYIŞ EVİ', 44, 0, 15, 24, 10, materials.house);
const streetLights = [];
const lampGlow = mat('Warm street lamp glow', [1, 0.72, 0.38], 0.35);
lampGlow.emissiveColor = new Color3(0.95, 0.52, 0.18);
for (let i = -2; i <= 2; i++) {
  box('Bench seat', i * 7, 0.42, 13, 4, 0.22, 1.05, materials.trunk);
  box('Bench back', i * 7, 0.95, 13.45, 4, 0.85, 0.18, materials.trunk);
  cylinder('Lamp post', i * 17, 3, -14, 0.16, 6, materials.roof);
  sphere('Lamp', i * 17, 6.1, -14, 0.34, 0.24, 0.34, lampGlow);
  const streetLight = new PointLight('Street light ' + i, new Vector3(i * 17, 5.8, -14), scene);
  streetLight.diffuse = new Color3(1, 0.72, 0.43); streetLight.range = 21; streetLight.intensity = 0;
  streetLights.push(streetLight);
}
for (let i = 0; i < 10; i++) {
  const x = (i % 5) * 13 - 26, z = Math.floor(i / 5) * 23 - 11;
  cylinder('Tree trunk', x, 1.5, z, 0.48, 3, materials.trunk);
  const crown = sphere('Tree crown', x, 3.8, z, 2.2, 2.6, 2.2, materials.leaves);
}
// Visual pass: sidewalks, crossings, storefront signs and richer street dressing.
const curbMat = mat('Warm stone curb', [0.62, 0.59, 0.51]);
const signMat = mat('Teal shop signage', [0.035, 0.34, 0.31], 0.5);
const signGlow = mat('Warm sign lettering', [0.96, 0.72, 0.36], 0.45);
signGlow.emissiveColor = new Color3(0.22, 0.12, 0.035);
const planterMat = mat('Planter stone', [0.34, 0.37, 0.35]);
box('North avenue sidewalk', 0, 0.12, -8.1, 190, 0.22, 2.1, curbMat);
box('South avenue sidewalk', 0, 0.12, 8.1, 190, 0.22, 2.1, curbMat);
box('West avenue sidewalk', -8.1, 0.12, 0, 2.1, 0.22, 190, curbMat);
box('East avenue sidewalk', 8.1, 0.12, 0, 2.1, 0.22, 190, curbMat);
for (let i = -4; i <= 4; i++) {
  box('Crosswalk north', i * 1.25, 0.075, -5.1, 0.72, 0.035, 2.3, materials.white);
  box('Crosswalk south', i * 1.25, 0.075, 5.1, 0.72, 0.035, 2.3, materials.white);
  box('Crosswalk east', 5.1, 0.075, i * 1.25, 2.3, 0.035, 0.72, materials.white);
  box('Crosswalk west', -5.1, 0.075, i * 1.25, 2.3, 0.035, 0.72, materials.white);
}
for (const [label, x, z, width] of [['POLİS', -20, -27.15, 10], ['XƏSTƏXANA', 20, -27.15, 13], ['MARKET', -20, 12.85, 9], ['KAFE', 20, 12.85, 8], ['AVTOSERVİS', 44, 24.85, 14], ['YANACAQ', -44, 24.85, 11]]) {
  box(label + ' sign panel', x, 4.15, z, width, 0.82, 0.18, signMat);
  box(label + ' sign accent', x, 3.69, z - 0.105, width * 0.72, 0.055, 0.035, signGlow);
}
for (let i = -3; i <= 3; i++) {
  const x = i * 11;
  box('Square paving detail', x, 0.125, 18, 0.12, 0.025, 10, curbMat);
  box('Square planter', x, 0.45, 36, 2.4, 0.72, 2.4, planterMat);
  cylinder('Planter tree trunk', x, 1.65, 36, 0.28, 2.4, materials.trunk);
  sphere('Planter foliage', x, 3.05, 36, 1.35, 1.55, 1.35, materials.leaves);
}
for (const mesh of scene.meshes) {
  mesh.receiveShadows = true;
  if (mesh.position.y > 0.35 && mesh.name !== 'World ground') shadowGenerator.addShadowCaster(mesh);
}

buildVisualOverhaul(scene, shadowGenerator);
scene.imageProcessingConfiguration.exposure = 1.12;
scene.imageProcessingConfiguration.contrast = 1.22;
mapStatusEl.textContent = 'AZ LIFE RP • BAKI ŞƏHƏRİ';

// Realist humanoid GLB: model yüklənməsə əvvəlki avatar avtomatik fallback olaraq qalır.
const CHARACTER_FILE = 'man_player.glb';
const characterEntities = new Set();
let characterContainer = null;
let characterInstanceId = 0;
const characterBones = {
  lThigh: /CC_Base_L_Thigh_/, rThigh: /CC_Base_R_Thigh_/,
  lCalf: /CC_Base_L_Calf_/, rCalf: /CC_Base_R_Calf_/,
  lArm: /CC_Base_L_Upperarm_/, rArm: /CC_Base_R_Upperarm_/,
  lFore: /CC_Base_L_Forearm_/, rFore: /CC_Base_R_Forearm_/
};
function attachCharacterModel(entity) {
  if (!characterContainer || entity.modelHolder) return;
  try {
    const id = ++characterInstanceId;
    const inst = characterContainer.instantiateModelsToScene(n => n + '_avatar_' + id, true, { doNotInstantiate: true });
    inst.animationGroups.forEach(group => group.stop());
    const roots = inst.rootNodes;
    const meshes = roots.flatMap(root => root.getChildMeshes(false));
    if (!meshes.length) throw new Error('GLB modelində mesh tapılmadı');
    const nodes = new Map();
    for (const root of roots) {
      nodes.set(root.name.replace(/_avatar_\d+$/, ''), root);
      for (const node of root.getDescendants(false)) nodes.set(node.name.replace(/_avatar_\d+$/, ''), node);
    }
    // Təbii dayanma pozası: modelin T-pose vəziyyətində qalmasının qarşısını alır.
    const stand = inst.animationGroups.find(group => group.name.includes('Standing_01'));
    if (stand) for (const targeted of stand.targetedAnimations) {
      const node = nodes.get(targeted.target.name.replace(/_avatar_\d+$/, ''));
      const keys = targeted.animation.getKeys();
      if (!node || !keys.length) continue;
      const property = targeted.animation.targetProperty;
      if (!['rotationQuaternion', 'position', 'scaling'].includes(property)) continue;
      const value = keys[0].value;
      if (property === 'rotationQuaternion') {
        if (!node.rotationQuaternion) node.rotationQuaternion = new Quaternion();
        node.rotationQuaternion.copyFrom(value);
      } else node[property].copyFrom(value);
    }
    roots.forEach(root => root.computeWorldMatrix(true));
    meshes.forEach(mesh => mesh.computeWorldMatrix(true));
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const mesh of meshes) {
      const bounds = mesh.getBoundingInfo().boundingBox;
      min = Vector3.Minimize(min, bounds.minimumWorld);
      max = Vector3.Maximize(max, bounds.maximumWorld);
    }
    const height = Math.max(0.01, max.y - min.y);
    const scale = 1.8 / height;
    const holder = new TransformNode('Character model ' + id, scene);
    holder.parent = entity.root;
    holder.rotation.y = -0.108;
    holder.scaling.setAll(scale);
    holder.position.set(-(min.x + max.x) * 0.5 * scale, -min.y * scale, -(min.z + max.z) * 0.5 * scale);
    roots.forEach(root => { root.parent = holder; });
    const bones = {};
    const base = {};
    for (const [role, pattern] of Object.entries(characterBones)) {
      for (const [name, node] of nodes) {
        if (pattern.test(name)) {
          if (!node.rotationQuaternion) node.rotationQuaternion = Quaternion.FromEulerAngles(node.rotation.x, node.rotation.y, node.rotation.z);
          bones[role] = node; base[role] = node.rotationQuaternion.clone(); break;
        }
      }
    }
    for (const mesh of meshes) {
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.receiveShadows = true;
      shadowGenerator.addShadowCaster(mesh);
      const materials = mesh.material?.subMaterials || [mesh.material];
      for (const material of materials) {
        if (!material) continue;
        const name = material.name.toLowerCase();
        const tint = name.includes('t_shirt') || name.includes('shirt') ? entity.torso.material?.diffuseColor :
          (name.includes('hair') ? entity.hair.material?.diffuseColor : null);
        if (tint) {
          if (material.diffuseColor) material.diffuseColor = tint.clone();
          if (material.albedoColor) material.albedoColor = tint.clone();
        }
      }
    }
    entity.fallbackMeshes?.forEach(mesh => mesh.setEnabled(false));
    entity.modelHolder = holder;
    entity.modelRoots = roots;
    entity.modelBones = bones;
    entity.modelBoneBase = base;
    entity.modelGait = 0;
  } catch (error) {
    console.warn('GLB avatar qoşulmadı:', error);
  }
}
function animateCharacterModel(entity, mode, dt) {
  if (!entity.modelBones) return;
  const rate = mode === 'run' ? 12.5 : 7.5;
  if (mode === 'walk' || mode === 'run') entity.modelGait += dt * rate;
  const phase = entity.modelGait || 0;
  const t = performance.now() / 1000;
  for (const [role, node] of Object.entries(entity.modelBones)) {
    node.rotationQuaternion.copyFrom(entity.modelBoneBase[role]);
  }
  const turn = (role, angle) => {
    const node = entity.modelBones[role], base = entity.modelBoneBase[role];
    if (node && base) node.rotationQuaternion.copyFrom(base.multiply(Quaternion.RotationAxis(Vector3.Right(), angle)));
  };
  if (mode === 'walk' || mode === 'run') {
    const swing = Math.sin(phase) * (mode === 'run' ? 0.88 : 0.52);
    turn('lThigh', swing); turn('rThigh', -swing);
    turn('lCalf', Math.max(0, -Math.cos(phase)) * (mode === 'run' ? 0.95 : 0.62));
    turn('rCalf', Math.max(0, Math.cos(phase)) * (mode === 'run' ? 0.95 : 0.62));
    turn('lArm', -swing * 0.72); turn('rArm', swing * 0.72);
    turn('lFore', mode === 'run' ? 0.38 : 0.12);
    turn('rFore', mode === 'run' ? 0.38 : 0.12);
  } else if (mode === 'wave') {
    turn('rArm', -1.48 + Math.sin(t * 8) * 0.12);
    turn('rFore', -0.72 + Math.sin(t * 10) * 0.22);
    turn('lArm', 0.08);
  } else if (mode === 'dance') {
    const sway = Math.sin(t * 5);
    turn('lArm', 1.05 + sway * 0.38); turn('rArm', -1.05 - sway * 0.38);
    turn('lFore', -0.5 + Math.sin(t * 7) * 0.18);
    turn('rFore', -0.5 - Math.sin(t * 7) * 0.18);
    turn('lThigh', sway * 0.32); turn('rThigh', -sway * 0.32);
    turn('lCalf', Math.max(0, sway) * 0.25); turn('rCalf', Math.max(0, -sway) * 0.25);
  } else if (mode === 'sit') {
    turn('lThigh', -1.12); turn('rThigh', -1.12);
    turn('lCalf', 1.28); turn('rCalf', 1.28);
    turn('lArm', -0.22); turn('rArm', -0.22);
    turn('lFore', -0.32); turn('rFore', -0.32);
  } else {
    const breath = Math.sin(t * 1.7) * 0.025;
    turn('lArm', breath); turn('rArm', -breath);
    turn('lFore', 0.035); turn('rFore', 0.035);
  }
}
const characterReady = SceneLoader.LoadAssetContainerAsync(import.meta.env.BASE_URL + 'assets/', CHARACTER_FILE, scene)
  .then(container => {
    characterContainer = container;
    characterEntities.forEach(attachCharacterModel);
    return true;
  })
  .catch(error => {
    console.warn('Personaj modeli yüklənmədi; prosedural model istifadə olunur.', error);
    return false;
  });

// Oyunçu və sadə animasiya hissələri.
function createWorldLabel(parent,text,height=2.2){
 const plane=MeshBuilder.CreatePlane('Player label '+text,{width:1.55,height:.38},scene);plane.parent=parent;plane.position.y=height;plane.billboardMode=Mesh.BILLBOARDMODE_ALL;plane.isPickable=false;
 const texture=new DynamicTexture('Player label texture '+text,{width:512,height:128},scene,true);texture.hasAlpha=true;texture.drawText(String(text).slice(0,24),null,92,'bold 54px Arial','#fff','rgba(5,15,24,.78)',true);
 const material=new StandardMaterial('Player label material '+text,scene);material.diffuseTexture=texture;material.opacityTexture=texture;material.emissiveColor=new Color3(1,1,1);material.disableLighting=true;material.backFaceCulling=false;plane.material=material;return plane;
}
function showSpeechBubble(entity,text){
 if(!entity||entity.root.isDisposed())return;
 if(entity.bubble){entity.bubble.dispose(false,true);entity.bubble=null;}
 entity.bubble=createWorldLabel(entity.root,String(text).slice(0,42),2.65);entity.bubble.scaling.setAll(.82);entity.bubbleUntil=performance.now()+4200;
}
function makeAvatar(name, position, isRemote = false) {
  const root = new TransformNode(name, scene); root.position.copyFrom(position);
  const shirt = isRemote ? mat(name + ' shirt', [0.68, 0.39, 0.12]) : materials.shirt;
  const skin = isRemote ? mat(name + ' skin', [0.64, 0.43, 0.31]) : materials.skin;
  const hairMaterial = isRemote ? mat(name + ' hair', [0.075, 0.055, 0.04]) : materials.roof;
  const pants = materials.pants;
  const torso = MeshBuilder.CreateCapsule(name + ' tailored jacket', { height: 1.02, radius: 0.34, tessellation: 16, subdivisions: 4 }, scene);
  torso.position.set(0, 1.28, 0); torso.material = shirt; torso.parent = root;
  const collar = cylinder(name + ' collar', 0, 1.83, 0, 0.28, 0.16, materials.roof, root);
  const neck = cylinder(name + ' neck', 0, 1.82, 0, 0.22, 0.25, skin, root);
  const head = sphere(name + ' head', 0, 2.10, 0.015, 0.325, 0.405, 0.315, skin, root);
  const hair = sphere(name + ' hair', 0, 2.34, -0.005, 0.34, 0.19, 0.33, hairMaterial, root);
  sphere(name + ' fringe', 0, 2.24, 0.265, 0.25, 0.085, 0.10, hairMaterial, root);
  sphere(name + ' nose', 0, 2.045, 0.325, 0.065, 0.09, 0.075, skin, root);
  const mouthMat = mat(name + ' mouth', [0.24, 0.075, 0.06], 0.55);
  sphere(name + ' mouth', 0, 1.94, 0.306, 0.09, 0.018, 0.018, mouthMat, root);
  const eyeMat = mat(name + ' eyes', [0.025, 0.035, 0.04], 0.35);
  for (const side of [-1, 1]) {
    sphere(name + ' eye', side * 0.13, 2.10, 0.335, 0.045, 0.055, 0.025, eyeMat, root);
    sphere(name + ' ear', side * 0.37, 2.07, 0.01, 0.075, 0.11, 0.07, skin, root);
  }
  const arm = (side, label) => {
    const pivot = new TransformNode(name + ' ' + label + ' pivot', scene);
    pivot.position.set(side * 0.37, 1.67, 0); pivot.parent = root;
    const upper = MeshBuilder.CreateCapsule(name + ' ' + label + ' upper sleeve', { height: 0.46, radius: 0.135, tessellation: 16, subdivisions: 3 }, scene);
    upper.position.y = -0.24; upper.material = shirt; upper.parent = pivot;
    const forearm = MeshBuilder.CreateCapsule(name + ' ' + label + ' forearm', { height: 0.43, radius: 0.105, tessellation: 16, subdivisions: 3 }, scene);
    forearm.position.y = -0.61; forearm.material = shirt; forearm.parent = pivot;
    const hand = sphere(name + ' ' + label + ' hand', 0, -0.86, 0.015, 0.105, 0.13, 0.105, skin, pivot);
    return pivot;
  };
  const leg = (side, label) => {
    const pivot = new TransformNode(name + ' ' + label + ' hip', scene);
    pivot.position.set(side * 0.19, 0.79, 0); pivot.parent = root;
    const thigh = MeshBuilder.CreateCapsule(name + ' ' + label + ' trousers', { height: 0.72, radius: 0.145, tessellation: 12 }, scene);
    thigh.position.y = -0.34; thigh.material = pants; thigh.parent = pivot;
    const shoe = MeshBuilder.CreateCapsule(name + ' ' + label + ' sneaker', { height: 0.42, radius: 0.13, tessellation: 16, subdivisions: 3 }, scene);
    shoe.rotation.x = Math.PI / 2; shoe.scaling.set(0.82, 0.72, 0.82); shoe.position.set(0, -0.78, 0.12); shoe.material = materials.shoes; shoe.parent = pivot;
    sphere(name + ' ' + label + ' shoe highlight', 0, -0.79, 0.23, 0.105, 0.035, 0.055, materials.white, pivot);
    return pivot;
  };
  const leftArm = arm(-1, 'left arm'), rightArm = arm(1, 'right arm');
  const leftLeg = leg(-1, 'left leg'), rightLeg = leg(1, 'right leg');
  const pelvis = MeshBuilder.CreateCapsule(name + ' pelvis', { height: 0.55, radius: 0.27, tessellation: 16, subdivisions: 3 }, scene);
  pelvis.scaling.set(1.25, 0.62, 0.92); pelvis.position.set(0, 0.88, 0); pelvis.material = pants; pelvis.parent = root;
  sphere(name + ' left shoulder', -0.34, 1.63, 0, 0.17, 0.19, 0.18, shirt, root);
  sphere(name + ' right shoulder', 0.34, 1.63, 0, 0.17, 0.19, 0.18, shirt, root);
  root.getChildMeshes().forEach(mesh => shadowGenerator.addShadowCaster(mesh));
  const entity = { root, torso, hair, leftArm, rightArm, leftLeg, rightLeg, bubble:null, bubbleUntil:0 };
  entity.nameTag=createWorldLabel(root,isRemote?name.replace(/^Player /,''):'Oyunçu',2.2);
  entity.fallbackMeshes = root.getChildMeshes().filter(mesh => mesh !== entity.nameTag).slice();
  characterEntities.add(entity);
  if (characterContainer) attachCharacterModel(entity);
  return entity;
}
function playEmote(entity, kind) {
  entity.emote = kind; entity.emoteTime = 4;
}
function animateEmote(entity, dt) {
  if (!entity.emoteTime || entity.emoteTime <= 0) {
    entity.emoteTime = 0;
    entity.torso.rotation.set(0, 0, 0);
    entity.leftArm.rotation.set(0, 0, 0); entity.rightArm.rotation.set(0, 0, 0);
    entity.leftLeg.rotation.set(0, 0, 0); entity.rightLeg.rotation.set(0, 0, 0);
    return false;
  }
  entity.emoteTime -= dt;
  const t = performance.now() / 260;
  animateCharacterModel(entity, entity.emote, dt);
  if (entity.emote === 'dance') {
    entity.leftArm.rotation.z = Math.sin(t) * 1.15;
    entity.rightArm.rotation.z = -Math.sin(t) * 1.15;
    entity.leftLeg.rotation.x = Math.sin(t) * 0.65;
    entity.rightLeg.rotation.x = -Math.sin(t) * 0.65;
    entity.torso.rotation.x = Math.sin(t * 2) * 0.08;
  } else if (entity.emote === 'sit') {
    entity.leftLeg.rotation.x = -1.05; entity.rightLeg.rotation.x = -1.05;
    entity.leftArm.rotation.x = -0.35; entity.rightArm.rotation.x = -0.35;
    entity.torso.rotation.x = -0.12;
  } else if (entity.emote === 'wave') {
    entity.rightArm.rotation.z = -1.25 + Math.sin(t * 2) * 0.22;
  }
  return true;
}
const avatar = makeAvatar('Local player', new Vector3(0, 0, 8));
const player = avatar.root;

const npcRoster = [
  { name: 'Rəşad', role: 'Polis əməkdaşı', x: -20, z: -30, tint: [0.12, 0.20, 0.32], span: 2.1 },
  { name: 'Aysel', role: 'Xəstəxana qeydiyyatçısı', x: 20, z: -30, tint: [0.18, 0.38, 0.34], span: 1.8 },
  { name: 'Murad', role: 'Market işçisi', x: -20, z: 10, tint: [0.52, 0.25, 0.10], span: 2.0 },
  { name: 'Nigar', role: 'Kafe işçisi', x: 20, z: 10, tint: [0.42, 0.16, 0.22], span: 1.7 },
  { name: 'Elvin', role: 'Mexanik', x: 44, z: 22, tint: [0.20, 0.28, 0.38], span: 2.0 },
  { name: 'Kamran', role: 'Yanacaqdoldurma işçisi', x: -44, z: 22, tint: [0.34, 0.30, 0.12], span: 1.8 }
];
const cityNpcs = npcRoster.map((data, index) => {
  const entity = makeAvatar('NPC ' + data.name, new Vector3(data.x, 0, data.z), true);
  entity.torso.material = mat('NPC outfit ' + data.name, data.tint);
  entity.originX = data.x; entity.originZ = data.z; entity.span = data.span;
  entity.phase = index * 1.7; entity.direction = index % 2 ? -1 : 1;
  entity.displayName = data.name; entity.role = data.role;
  return entity;
});
let nearbyNpc = null;
const interactButton = document.querySelector('#interact');
function findNearbyNpc() {
  const position = driving ? car.position : player.position;
  let closest = null, closestDistance = 4.2;
  for (const npc of cityNpcs) {
    const distance = Vector3.Distance(position, npc.root.position);
    if (distance < closestDistance) { closest = npc; closestDistance = distance; }
  }
  nearbyNpc = closest;
  interactButton.classList.toggle('hidden', !nearbyNpc || driving);
  if (nearbyNpc && !driving) interactButton.textContent = 'DANIŞ: ' + nearbyNpc.displayName.toLocaleUpperCase('az-AZ');
}
const npcJobs = { 'Polis əməkdaşı': 'Polis', 'Xəstəxana qeydiyyatçısı': 'Həkim', 'Market işçisi': 'Market işçisi', 'Mexanik': 'Mexanik' };
const npcJobButton = document.querySelector('#npcJob');
interactButton.onclick = () => {
  if (!nearbyNpc || driving) return;
  const availableJob = npcJobs[nearbyNpc.role];
  npcJobButton.classList.toggle('hidden', !availableJob);
  npcJobButton.textContent = availableJob ? availableJob.toLocaleUpperCase('az-AZ') + ' PEŞƏSİNƏ QOŞUL' : 'PEŞƏ TƏKLİFİ YOXDUR';
  npcJobButton.dataset.job = availableJob || '';
  const lines = {
    'Polis əməkdaşı': 'Salam! Şəhərdə qaydalara əməl et. Şübhəli hadisə görsən, polis bölməsinə yaxınlaş.',
    'Xəstəxana qeydiyyatçısı': 'Xoş gəlmisən! Tibbi yardım üçün xəstəxananın girişinə yaxınlaş.',
    'Market işçisi': 'Salam! Marketdə gündəlik ehtiyaclarını qarşılaya bilərsən. Uğurlu alış-verişlər!',
    'Kafe işçisi': 'Buyur, xoş gəlmisən! Bir az dincəl, şəhər həyatının dadını çıxar.',
    'Mexanik': 'Maşında problem var? Avtoservisə gəl, avtomobilinə baxaq.',
    'Yanacaqdoldurma işçisi': 'Salam! Yanacaq doldurmaq üçün məntəqənin nişanlanmış sahəsinə yaxınlaş.'
  };
  document.querySelector('#taskNotice').textContent = nearbyNpc.displayName + ': ' + lines[nearbyNpc.role];
};
npcJobButton.onclick = async () => {
  const job = npcJobButton.dataset.job;
  if (!job) return;
  await profileAction('/api/profile/job', 'PATCH', { job }, 'Yeni peşən: ' + job + '. İş yerinə gedib tapşırıqlara başlaya bilərsən.');
  await loadMission();
  npcJobButton.classList.add('hidden');
};
const homeInterior=new TransformNode('Rent apartment interior',scene);
box('Apartment floor',70,.02,70,12,.18,12,materials.pavement,homeInterior);
box('Apartment back wall',70,1.6,76,12,3.2,.25,materials.house,homeInterior);
box('Apartment left wall',64,1.6,70,.25,3.2,12,materials.house,homeInterior);
box('Apartment right wall',76,1.6,70,.25,3.2,12,materials.house,homeInterior);
box('Apartment sofa',67.5,.55,72.5,3.1,.85,1.2,materials.blue,homeInterior);
box('Apartment table',72.5,.55,72.2,2.1,.18,1.2,materials.trunk,homeInterior);
box('Apartment bed',73,.42,67.1,2.8,.35,3.4,materials.hospital,homeInterior);
homeInterior.setEnabled(false);
const camera = new ArcRotateCamera('Follow camera', Math.PI / 2, 1.12, 7.5, new Vector3(0, 1, 8), scene);
camera.lowerRadiusLimit = 4.5; camera.upperRadiusLimit = 10; camera.lowerBetaLimit = 0.75; camera.upperBetaLimit = 1.42;
camera.panningSensibility = 0; camera.wheelPrecision = 45; camera.attachControl(canvas, true);
camera.inputs.removeByType('ArcRotateCameraKeyboardMoveInput');

const car = new TransformNode('Baku sedan', scene); car.position.set(8, 0, 8);
const carPaint = mat('Metallic deep blue body', [0.025, 0.16, 0.31], 0.28);
const carTrim = mat('Satin chrome trim', [0.56, 0.63, 0.66], 0.22);
const carGlass = mat('Tinted blue glass', [0.035, 0.105, 0.15], 0.18);
const lampMat = mat('LED headlight', [0.82, 0.91, 1.0], 0.18); lampMat.emissiveColor = new Color3(0.42, 0.52, 0.62);
const tailMat = mat('Red tail lamp', [0.55, 0.025, 0.035], 0.2); tailMat.emissiveColor = new Color3(0.2, 0.008, 0.012);
const brakeLampMat = mat('Brake lamp glow', [0.8, 0.035, 0.025], 0.2); brakeLampMat.emissiveColor = new Color3(0.025, 0.002, 0.001);
box('Car lower chassis', 0, 0.52, 0, 1.94, 0.34, 4.28, materials.rubber, car);
const carBody = box('Car sculpted body', 0, 0.78, 0, 2.02, 0.64, 4.15, carPaint, car);
box('Car hood', 0, 1.04, -1.25, 1.88, 0.12, 1.35, carPaint, car);
box('Car trunk', 0, 1.02, 1.48, 1.84, 0.13, 0.85, carPaint, car);
box('Car cabin', 0, 1.48, 0.12, 1.68, 0.82, 1.92, carGlass, car);
box('Front windshield', 0, 1.52, -0.88, 1.48, 0.66, 0.045, materials.glass, car);
box('Rear windshield', 0, 1.51, 1.10, 1.46, 0.62, 0.045, materials.glass, car);
for (const side of [-1, 1]) {
  box('Side front window', side * 0.855, 1.52, -0.40, 0.035, 0.55, 0.78, carGlass, car);
  box('Side rear window', side * 0.855, 1.52, 0.48, 0.035, 0.55, 0.72, carGlass, car);
  box('Window pillar', side * 0.87, 1.50, 0.04, 0.06, 0.76, 0.10, carTrim, car);
  box('Side mirror', side * 1.03, 1.34, -0.72, 0.22, 0.15, 0.24, carPaint, car);
  box('Front door handle', side * 1.02, 0.91, -0.05, 0.06, 0.055, 0.28, carTrim, car);
  box('Rear door handle', side * 1.02, 0.91, 0.78, 0.06, 0.055, 0.28, carTrim, car);
  box('Side skirt', side * 0.94, 0.43, 0, 0.10, 0.13, 2.6, materials.rubber, car);
}
box('Front grille', 0, 0.72, -2.09, 0.92, 0.22, 0.045, materials.rubber, car);
box('Front chrome grille bar', 0, 0.75, -2.12, 0.78, 0.035, 0.025, carTrim, car);
box('Front bumper', 0, 0.49, -2.13, 2.0, 0.20, 0.16, carTrim, car);
box('Rear bumper', 0, 0.49, 2.13, 2.0, 0.20, 0.16, carTrim, car);
for (const x of [-0.68, 0.68]) {
  box('LED headlight', x, 0.92, -2.105, 0.48, 0.19, 0.06, lampMat, car);
  box('Rear light', x, 0.94, 2.105, 0.42, 0.20, 0.06, tailMat, car);
  box('Rear brake light', x, 0.82, 2.11, 0.28, 0.055, 0.065, brakeLampMat, car);
  box('Fog lamp', x * 1.22, 0.55, -2.13, 0.18, 0.10, 0.045, lampMat, car);
}
box('Front license plate', 0, 0.57, -2.22, 0.56, 0.16, 0.025, materials.white, car);
box('Rear license plate', 0, 0.57, 2.22, 0.56, 0.16, 0.025, materials.white, car);
// Cabin detailing: dashboard, seats, steering wheel, console and interior trim.
const interiorMat = mat('Charcoal leather interior', [0.045, 0.055, 0.068], 0.72);
const seatMat = mat('Seat leather', [0.075, 0.09, 0.11], 0.58);
const stitchMat = mat('Interior satin stitching', [0.24, 0.28, 0.31], 0.45);
box('Dashboard upper', 0, 1.19, -0.77, 1.48, 0.20, 0.38, interiorMat, car);
box('Dashboard fascia', 0, 1.08, -0.72, 1.38, 0.13, 0.18, stitchMat, car);
box('Center display', 0, 1.27, -0.88, 0.42, 0.20, 0.035, materials.glass, car);
box('Center console', 0, 0.91, -0.12, 0.42, 0.16, 1.05, interiorMat, car);
box('Gear selector', 0, 1.02, -0.24, 0.12, 0.22, 0.14, carTrim, car);
for (const x of [-0.48, 0.48]) {
  box('Front seat cushion', x, 0.99, 0.18, 0.62, 0.18, 0.68, seatMat, car);
  box('Front seat back', x, 1.34, 0.48, 0.62, 0.68, 0.18, seatMat, car);
  box('Front headrest', x, 1.76, 0.48, 0.38, 0.22, 0.16, seatMat, car);
  box('Rear seat cushion', x * 0.78, 1.00, 1.25, 0.68, 0.16, 0.58, seatMat, car);
  box('Rear seat back', x * 0.78, 1.30, 1.48, 0.68, 0.48, 0.16, seatMat, car);
}
const steeringWheel = MeshBuilder.CreateTorus('Steering wheel', { diameter: 0.48, thickness: 0.045, tessellation: 20 }, scene);
steeringWheel.position.set(-0.48, 1.31, -0.65); steeringWheel.rotation.x = Math.PI / 2; steeringWheel.material = interiorMat; steeringWheel.parent = car;
box('Steering column', -0.48, 1.18, -0.51, 0.10, 0.12, 0.28, interiorMat, car);
box('Rear view mirror', 0, 1.83, -0.77, 0.34, 0.07, 0.10, carTrim, car);
box('Roof antenna', 0.48, 1.92, 0.66, 0.035, 0.20, 0.035, interiorMat, car);
for (const side of [-1, 1]) {
  box('Door inner trim', side * 0.79, 1.04, 0.28, 0.08, 0.42, 1.36, interiorMat, car);
  box('Door armrest', side * 0.82, 1.12, 0.30, 0.08, 0.07, 0.62, stitchMat, car);
  box('Door window switch', side * 0.86, 1.17, 0.05, 0.035, 0.035, 0.18, carTrim, car);
}
const wheels = [];
for (const x of [-1, 1]) for (const z of [-1.35, 1.35]) {
  const pivot = new TransformNode('Wheel steering pivot', scene);
  pivot.position.set(x, 0, z); pivot.parent = car;
  const wheel = cylinder('Alloy tyre', 0, 0.43, 0, 0.74, 0.24, materials.rubber, pivot);
  wheel.rotation.z = Math.PI / 2;
  const rim = cylinder('Alloy rim', 0.012, 0.43, 0, 0.43, 0.255, carTrim, pivot);
  rim.rotation.z = Math.PI / 2;
  const hub = cylinder('Wheel hub', 0.02, 0.43, 0, 0.18, 0.265, materials.roof, pivot);
  hub.rotation.z = Math.PI / 2;
  for (let spoke = 0; spoke < 5; spoke++) {
    const angle = spoke * Math.PI * 2 / 5;
    const spokeMesh = box('Alloy spoke', 0.025, 0.43 + Math.sin(angle) * 0.13, Math.cos(angle) * 0.13, 0.055, 0.055, 0.25, carTrim, pivot);
    spokeMesh.rotation.x = angle;
  }
  wheels.push({ pivot, roll: wheel, front: z < 0 });
}
car.getChildMeshes().forEach(mesh => shadowGenerator.addShadowCaster(mesh));
// Low-poly traffic moves along the avenue for a livelier city without heavy physics.
const trafficCars=[];
for(let i=0;i<4;i++){
 const root=new TransformNode('Traffic '+i,scene),paint=mat('Traffic paint '+i,[[.58,.13,.11],[.12,.3,.42],[.66,.62,.48],[.16,.18,.2]][i],.4);
 box('Traffic body '+i,0,.58,0,1.7,.48,3.2,paint,root);box('Traffic cabin '+i,0,1.03,.12,1.35,.48,1.5,materials.glass,root);
 for(const side of [-1,1])for(const z of [-1,1]){const tire=cylinder('Traffic tyre '+i,side*.86,.38,z,.58,.18,materials.rubber,root);tire.rotation.z=Math.PI/2;}
 root.position.set(-75+i*38,0,i%2?4.4:-4.4);root.rotation.y=i%2?Math.PI/2:-Math.PI/2;trafficCars.push({root,speed:i%2?-3.4:2.8});
}

// BMW GLB qarajı: əsas fizika mövcud avtomobil kökündə qalır, vizual model dəyişir.
const proceduralCarMeshes = car.getChildMeshes().slice();
const vehicleCatalog = [
  { id: 'bmw1', name: 'BMW Sport Sedan', file: 'bmw_1.glb' },
  { id: 'bmw3', name: 'BMW Coupe', file: 'bmw_3.glb' }
];
const loadedVehicleModels = new Map();
let selectedVehicleId = 'default';
let selectedVehicleName = 'Bakı Sedan';
let activeVehicleWheels = [];

async function loadVehicleModel(definition) {
  try {
    const container = await SceneLoader.LoadAssetContainerAsync(import.meta.env.BASE_URL + 'assets/', definition.file, scene);
    container.addAllToScene();
    const visualRoot = new TransformNode(definition.id + ' visual root', scene);
    for (const node of container.rootNodes) node.parent = visualRoot;
    visualRoot.computeWorldMatrix(true);
    const modelMeshes = container.meshes.filter(mesh => mesh.getTotalVertices && mesh.getTotalVertices() > 0);
    if (!modelMeshes.length) throw new Error('Modeldə görünən mesh tapılmadı');
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const mesh of modelMeshes) {
      mesh.computeWorldMatrix(true);
      const bounds = mesh.getBoundingInfo().boundingBox;
      min = Vector3.Minimize(min, bounds.minimumWorld);
      max = Vector3.Maximize(max, bounds.maximumWorld);
      mesh.receiveShadows = true;
      shadowGenerator.addShadowCaster(mesh);
    }
    const size = max.subtract(min);
    const scale = 4.35 / Math.max(size.x, size.z, 0.001);
    visualRoot.scaling.setAll(scale);
    visualRoot.position.set(-((min.x + max.x) / 2) * scale, -min.y * scale, -((min.z + max.z) / 2) * scale);
    visualRoot.parent = car;
    const wheelNodes = [...container.transformNodes, ...container.meshes]
      .filter(node => /wheel|tire|tyre|rim|disk/i.test(node.name || '') && node !== visualRoot);
    loadedVehicleModels.set(definition.id, { root: visualRoot, container, wheelNodes });
    visualRoot.setEnabled(false);
    const button = document.querySelector('#select-' + definition.id);
    if (button) { button.disabled = false; button.textContent = definition.name; }
    return true;
  } catch (error) {
    console.warn('Vehicle model could not be loaded:', definition.file, error);
    const button = document.querySelector('#select-' + definition.id);
    if (button) { button.disabled = true; button.textContent = definition.name + ' · yüklənmədi'; }
    return false;
  }
}
const loadingVehicles=new Set();
async function selectVehicleModel(id) {
  const chosen = vehicleCatalog.find(item => item.id === id) || (id === 'default' ? { id, name: 'Bakı Sedan' } : null);
  if (!chosen) return false;
  if (id !== 'default' && !loadedVehicleModels.has(id)) {
    if(loadingVehicles.has(id))return false;
    loadingVehicles.add(id);
    const notice=document.querySelector('#vehicleNotice');if(notice)notice.textContent=chosen.name+' yüklənir...';
    const ok=await loadVehicleModel(chosen);loadingVehicles.delete(id);
    if(!ok){if(notice)notice.textContent=chosen.name+' yüklənmədi. Bakı Sedan aktivdir.';return false;}
  }
  for (const model of loadedVehicleModels.values()) model.root.setEnabled(false);
  const selected = loadedVehicleModels.get(id);
  proceduralCarMeshes.forEach(mesh => mesh.setEnabled(id === 'default'));
  if (selected) selected.root.setEnabled(true);
  selectedVehicleId = id;
  selectedVehicleName = id === 'default' ? 'Bakı Sedan' : chosen.name;
  activeVehicleWheels = selected ? selected.wheelNodes : [];
  const label = document.querySelector('#selectedVehicleLabel');
  const notice = document.querySelector('#vehicleNotice');
  if (label) label.textContent = selectedVehicleName;
  if (notice) notice.textContent = selectedVehicleName + ' seçildi. İdarə etməyə hazırsan.';
  document.querySelectorAll('[data-vehicle]').forEach(button => button.classList.toggle('active', button.dataset.vehicle === id));
  return true;
}
async function chooseVehicle(id){
 const ok=await selectVehicleModel(id);if(ok&&token&&profile.vehicle)await profileAction('/api/profile/vehicle/select','PATCH',{selectedVehicle:id},'Avtomobil seçimi yadda saxlanıldı.');
}
document.querySelector('#select-default')?.addEventListener('click',()=>chooseVehicle('default'));
document.querySelector('#select-bmw1')?.addEventListener('click',()=>chooseVehicle('bmw1'));
document.querySelector('#select-bmw3')?.addEventListener('click',()=>chooseVehicle('bmw3'));
Promise.all(vehicleCatalog.map(loadVehicleModel)).then(()=>selectVehicleModel(profile.selectedVehicle||selectedVehicleId));

let driving = false, carSpeed = 0, carYaw = 0, braking = false;
let moveX = 0, moveY = 0, jumpV = 0, grounded = true, sprinting = false;
let token = '', socket = null, sendTimer = 0, walkTime = 0, yaw = 0;
let myUsername=localStorage.getItem('azlife_user')||'',reconnectAttempts=0,reconnectTimer=null,manualClose=false;
const driveButton = document.querySelector('#driveToggle');
const speedEl = document.querySelector('#speedometer');
const brakeButton = document.querySelector('#brake');
brakeButton.onpointerdown = e => { e.preventDefault(); braking = true; brakeButton.setPointerCapture(e.pointerId); };
brakeButton.onpointerup = brakeButton.onpointercancel = () => { braking = false; };
driveButton.onclick = () => {
  if (!driving) {
    if (!profile.vehicle) { speedEl.textContent = 'Əvvəl sedan al'; return; }
    if (profile.fuel <= 0) { speedEl.textContent = 'Yanacaq bitib'; return; }
    if (Vector3.Distance(player.position, car.position) > 7) { speedEl.textContent = 'Maşına yaxınlaş'; return; }
    driving = true; carSpeed = 0; carYaw = car.rotation.y; player.setEnabled(false);
    brakeButton.classList.remove('hidden'); driveButton.textContent = 'MAŞINDAN DÜŞ';
  } else {
    driving = false; carSpeed = 0; braking = false; brakeButton.classList.add('hidden');
    player.setEnabled(true); player.position.set(car.position.x + 2, 0, car.position.z);
    driveButton.textContent = 'MAŞINA MİN'; speedEl.textContent = '0 km/s';
  }
};

const remote=new Map(),remoteTargets=new Map(),remoteCars=new Map(),remoteCarTargets=new Map();
function createRemoteCar(name){
 const root=new TransformNode('Remote vehicle '+name,scene);
 const paint=mat('Remote vehicle paint '+name,[.07,.19,.31],.32);
 const trim=mat('Remote vehicle trim '+name,[.48,.54,.58],.28);
 const glass=mat('Remote vehicle glass '+name,[.025,.075,.11],.2);
 const lamps=mat('Remote vehicle lamps '+name,[.8,.9,1],.2);lamps.emissiveColor=new Color3(.25,.32,.4);
 box('Remote car chassis '+name,0,.48,0,1.9,.3,4.1,materials.rubber,root);
 box('Remote car body '+name,0,.72,0,1.96,.58,4.0,paint,root);
 box('Remote car hood '+name,0,1.02,-1.28,1.82,.12,1.28,paint,root);
 box('Remote car trunk '+name,0,1.0,1.45,1.8,.12,.82,paint,root);
 box('Remote car cabin '+name,0,1.38,.12,1.62,.72,1.92,glass,root);
 box('Remote front glass '+name,0,1.4,-.88,1.44,.56,.04,materials.glass,root);
 box('Remote rear glass '+name,0,1.4,1.1,1.4,.54,.04,materials.glass,root);
 for(const side of [-1,1]){
   box('Remote side glass '+name,side*.82,1.4,.02,.035,.48,1.55,glass,root);
   box('Remote window pillar '+name,side*.85,1.4,.12,.06,.68,.1,trim,root);
   box('Remote mirror '+name,side*.98,1.28,-.72,.2,.13,.22,paint,root);
   box('Remote side skirt '+name,side*.92,.43,0,.1,.12,2.5,materials.rubber,root);
 }
 for(const side of [-1,1]){
   box('Remote headlamp '+name,side*.66,.89,-2.02,.42,.16,.05,lamps,root);
   box('Remote tail lamp '+name,side*.66,.88,2.02,.4,.16,.05,tailMat,root);
 }
 box('Remote front bumper '+name,0,.49,-2.05,1.94,.18,.14,trim,root);
 box('Remote rear bumper '+name,0,.49,2.05,1.94,.18,.14,trim,root);
 for(const side of [-1,1])for(const z of [-1.34,1.34]){
   const tire=cylinder('Remote tyre '+name,side*.96,.43,z,.7,.22,materials.rubber,root);tire.rotation.z=Math.PI/2;
   const rim=cylinder('Remote alloy '+name,side*.975,.43,z,.4,.235,trim,root);rim.rotation.z=Math.PI/2;
 }
 createWorldLabel(root,name,2.05);root.getChildMeshes().forEach(mesh=>shadowGenerator.addShadowCaster(mesh));return {root};
}
function disposeRemote(name){
 const entity=remote.get(name);if(entity){entity.root.dispose();remote.delete(name);}
 const vehicle=remoteCars.get(name);if(vehicle){vehicle.root.getChildMeshes().forEach(mesh=>shadowGenerator.removeShadowCaster(mesh));vehicle.root.dispose();remoteCars.delete(name);}
 remoteTargets.delete(name);remoteCarTargets.delete(name);
}
function connectSocket() {
  clearTimeout(reconnectTimer); manualClose=false;
  socket = new WebSocket(WS_URL + '?token=' + encodeURIComponent(token));
  socket.onopen = () => { reconnectAttempts=0; statusEl.textContent = 'BAKI • SERVERƏ BAĞLANDI'; };
  socket.onclose = e => {
    statusEl.textContent = 'BAKI • SERVER BAĞLANTISI KƏSİLDİ';
    for(const name of [...remote.keys()])disposeRemote(name);
    if (e.code === 1008 || e.code === 4000) { manualClose=true;
      localStorage.removeItem('azlife_token'); localStorage.removeItem('azlife_user'); token = '';
      document.querySelector('#controls').classList.add('hidden'); document.querySelector('#right').classList.add('hidden');
      document.querySelector('#auth').classList.remove('hidden'); document.querySelector('#authMsg').textContent = e.code===4000?'Hesab başqa cihazda açıldı.':'Sessiya bitib. Yenidən daxil ol.';
      return;
    }
    if(!manualClose&&token){const delay=Math.min(15000,1000*2**reconnectAttempts++);reconnectTimer=setTimeout(connectSocket,delay);}
  };
  socket.onmessage = e => {
    let d; try { d = JSON.parse(e.data); } catch { return; }
    if (d.type === 'welcome' || d.type === 'presence') document.querySelector('#online').textContent = 'Onlayn: ' + d.online;
    if (d.type === 'chat') { const row=document.createElement('div');row.textContent=d.username+': '+d.text;document.querySelector('#messages').append(row);const speaker=d.username===myUsername?avatar:remote.get(d.username);if(speaker)showSpeechBubble(speaker,d.text); }
    if(d.type==='private_message'){const row=document.createElement('div');row.textContent='[ŞƏXSİ] '+d.from+': '+d.text;document.querySelector('#messages').append(row);}
    if(d.type==='system')notify(d.text,'ok');
    if(d.type==='fuel_update'){profile.fuel=Number(d.fuel);renderProfile();}
    if(d.type==='fuel_empty'){carSpeed=0;driving=false;player.setEnabled(true);brakeButton.classList.add('hidden');driveButton.textContent='MAŞINA MİN';notify('Yanacaq bitdi. Yanacaq məntəqəsinə get.','warn');}
    if (d.type === 'position_reset') {
      const p = d.position || d;
      const target = driving ? car : player;
      target.position.set(Number(p.x) || 0, Number(p.y) || 0, Number(p.z) || 0);
      if (driving) { carSpeed = 0; player.position.copyFrom(car.position); }
      camera.target.copyFrom(player.position);
      notify('Hərəkət sürəti server tərəfindən düzəldildi.', 'warn');
    }
    if (d.type === 'player_left') {
      const name = d.username;
      disposeRemote(name);
    }
    if (d.type === 'player_emote') {
      const target = remote.get(d.username); if (target) playEmote(target, d.emote);
    }
    if (d.type === 'player_position') {
      const p=d.player;if(!p||p.username===myUsername)return;
      if(!remote.has(p.username))remote.set(p.username,makeAvatar('Player '+p.username,new Vector3(p.x,0,p.z),true));
      const pos=new Vector3(Number(p.x)||0,0,Number(p.z)||0);
      remoteTargets.set(p.username,{position:pos,yaw:Number(p.yaw)||0});
      const entity=remote.get(p.username);
      if(p.driving){if(!remoteCars.has(p.username))remoteCars.set(p.username,createRemoteCar(p.username));entity.root.setEnabled(false);remoteCars.get(p.username).root.setEnabled(true);remoteCarTargets.set(p.username,{position:pos.clone(),yaw:Number(p.yaw)||0});}
      else{entity.root.setEnabled(true);const vehicle=remoteCars.get(p.username);if(vehicle)vehicle.root.setEnabled(false);remoteCarTargets.delete(p.username);}
    }
  };
}
async function auth(path) {
  const username = document.querySelector('#username').value.trim();
  const password = document.querySelector('#password').value;
  const msg = document.querySelector('#authMsg');
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username) || password.length < 8) { msg.textContent = 'Ad 3-24 simvol, şifrə ən azı 8 simvol olmalıdır.'; return; }
  msg.textContent = 'Server yoxlanılır...';
  try {
    const r = await fetch(API_URL + '/api/auth/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Sorğu uğursuz oldu');
    token = d.token; myUsername=d.player?.username||username; localStorage.setItem('azlife_token', token); localStorage.setItem('azlife_user',myUsername); if(avatar.nameTag){avatar.nameTag.dispose(false,true);avatar.nameTag=createWorldLabel(avatar.root,myUsername,2.2);}
    document.querySelector('#auth').classList.add('hidden'); document.querySelector('#controls').classList.remove('hidden');
    document.querySelector('#right').classList.remove('hidden'); document.querySelector('#appearancePanel').classList.remove('hidden');
    await loadProfile(); loadFriends(); connectSocket();
  } catch (e) { msg.textContent = e.message; }
}
document.querySelector('#login').onclick = () => auth('login');
document.querySelector('#register').onclick = () => auth('register');
document.querySelector('#logout').onclick = () => { manualClose=true;clearTimeout(reconnectTimer);localStorage.removeItem('azlife_token');localStorage.removeItem('azlife_user');token='';socket?.close();location.reload(); };
document.querySelector('#chatToggle').onclick = () => {
  const chat = document.querySelector('#chat'); chat.classList.toggle('hidden');
  if (!chat.classList.contains('hidden')) loadFriends();
};
document.querySelector('#addFriend').onclick = async () => {
  const input = document.querySelector('#friendName'), username = input.value.trim();
  if (!username) return;
  try {
    const result = await apiRequest('/api/friends/request', 'POST', { username });
    document.querySelector('#taskNotice').textContent = result.message; input.value = ''; loadFriends();
  } catch (error) { document.querySelector('#taskNotice').textContent = error.message; }
};
document.querySelector('#chatForm').onsubmit = e => {
  e.preventDefault(); const input = document.querySelector('#chatInput');
  if (input.value.trim() && socket?.readyState === 1) socket.send(JSON.stringify({ type: 'chat', text: input.value.trim() }));
  input.value = '';
};
document.querySelector('#jump').onclick = () => { if (grounded && !driving) { jumpV = 7; grounded = false; } };
function sendEmote(kind) {
  if (driving) return;
  playEmote(avatar, kind);
  if (socket?.readyState === 1) socket.send(JSON.stringify({ type: 'emote', emote: kind }));
}
document.querySelector('#dance').onclick = () => sendEmote('dance');
document.querySelector('#sit').onclick = () => sendEmote('sit');
document.querySelector('#wave').onclick = () => sendEmote('wave');
const sprintButton = document.querySelector('#sprint');
sprintButton.onpointerdown = e => { e.preventDefault(); sprinting = true; sprintButton.setPointerCapture(e.pointerId); };
sprintButton.onpointerup = sprintButton.onpointercancel = () => { sprinting = false; };
const stick = document.querySelector('#stick');
const knob = document.querySelector('#knob');
let stickPointerId = null, stickActive=false;

function resetStick() {
  stickActive=false;
  moveX = 0;
  moveY = 0;
  stickPointerId = null;
  knob.style.transform = 'translate(-50%, -50%) translate3d(0, 0, 0)';
}

function updateStick(e) {
  const rect = stick.getBoundingClientRect();
  const knobSize = knob.getBoundingClientRect().width || 46;
  const radius = Math.max(1, Math.min(rect.width, rect.height) / 2 - knobSize / 2 - 4);
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const dx = e.clientX - centerX;
  const dy = e.clientY - centerY;
  const distance = Math.hypot(dx, dy);
  const clampedDistance = Math.min(distance, radius);
  const deadZone = 0.08;
  const rawAmount = clampedDistance / radius;
  const amount = rawAmount <= deadZone ? 0 : (rawAmount - deadZone) / (1 - deadZone);
  const directionX = distance > 0 ? dx / distance : 0;
  const directionY = distance > 0 ? dy / distance : 0;

  moveX = directionX * amount;
  moveY = directionY * amount;
  knob.style.transform =
    'translate(-50%, -50%) translate3d(' +
    directionX * clampedDistance + 'px,' +
    directionY * clampedDistance + 'px,0)';
}

stick.addEventListener('pointerdown', e => {
  if (stickPointerId !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault();
  stickPointerId = e.pointerId; stickActive=true;
  try { stick.setPointerCapture(e.pointerId); } catch {}
  updateStick(e);
});
stick.addEventListener('pointermove', e => {
  if (e.pointerId !== stickPointerId) return;
  e.preventDefault();
  updateStick(e);
});
stick.addEventListener('pointerup', e => {
  if (e.pointerId === stickPointerId) resetStick();
});
stick.addEventListener('pointercancel', e => {
  if (e.pointerId === stickPointerId) resetStick();
});
stick.addEventListener('lostpointercapture', e => {
  if (e.pointerId === stickPointerId) resetStick();
});
window.addEventListener('blur', resetStick);
const keyboard=new Set();
window.addEventListener('keydown',e=>{if(e.target?.matches?.('input,textarea,select'))return;const k=e.key.toLowerCase();if(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright',' '].includes(k))e.preventDefault();keyboard.add(k);if(k===' '&&grounded&&!driving){jumpV=7;grounded=false;}if(k==='shift')sprinting=true;});
window.addEventListener('keyup',e=>{const k=e.key.toLowerCase();keyboard.delete(k);if(k==='shift')sprinting=false;});
function readKeyboardGamepad(){
 const x=(keyboard.has('d')||keyboard.has('arrowright')?1:0)-(keyboard.has('a')||keyboard.has('arrowleft')?1:0);
 const y=(keyboard.has('s')||keyboard.has('arrowdown')?1:0)-(keyboard.has('w')||keyboard.has('arrowup')?1:0);
 if(x||y){moveX=x;moveY=y;}else if(!stickActive){moveX=0;moveY=0;}
 const pads=navigator.getGamepads?.()||[],pad=[...pads].find(Boolean);
 if(pad){const px=Math.abs(pad.axes[0]||0)>.14?pad.axes[0]:0,py=Math.abs(pad.axes[1]||0)>.14?pad.axes[1]:0;if(px||py){moveX=px;moveY=py;}if(pad.buttons[0]?.pressed&&grounded&&!driving){jumpV=7;grounded=false;}if(pad.buttons[1]?.pressed)sprinting=true;else if(!keyboard.has('shift'))sprinting=false;}
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) resetStick();
});


let profile = { cash: 1250, bank: 0, job: 'İşsiz', taskProgress: 0, home: null, vehicle: null, selectedVehicle:'default', missionCount:0, fuel: 100, hair: 'Qara', outfit: 'Şəhər geyimi' };
let isInsideHome=false;
const cashEl = document.querySelector('#cashValue'), bankEl = document.querySelector('#bankValue');
const jobEl = document.querySelector('#jobValue'), taskEl = document.querySelector('#taskValue');
const fuelEl = document.querySelector('#fuelValue');
function applyAppearance() {
  if (!avatar?.hair || !avatar?.torso) return;
  const hairColors = { 'Qara': [0.035,0.03,0.028], 'Qəhvəyi': [0.22,0.11,0.055], 'Sarışın': [0.72,0.58,0.28] };
  const outfitColors = { 'Şəhər geyimi': [0.055,0.20,0.31], 'Klassik': [0.24,0.25,0.29], 'Sport': [0.10,0.38,0.27] };
  avatar.hair.material = mat('Player hair ' + profile.hair, hairColors[profile.hair] || hairColors.Qara);
  avatar.torso.material = mat('Player outfit ' + profile.outfit, outfitColors[profile.outfit] || outfitColors['Şəhər geyimi']);
  if (avatar.modelRoots) {
    for (const root of avatar.modelRoots) for (const mesh of root.getChildMeshes(false)) {
      const mats = mesh.material?.subMaterials || [mesh.material];
      for (const material of mats) {
        if (!material) continue;
        const name = material.name.toLowerCase();
        const tint = name.includes('t_shirt') || name.includes('shirt') ? avatar.torso.material.diffuseColor :
          (name.includes('hair') ? avatar.hair.material.diffuseColor : null);
        if (tint) {
          if (material.diffuseColor) material.diffuseColor = tint.clone();
          if (material.albedoColor) material.albedoColor = tint.clone();
        }
      }
    }
  }
}
function renderProfile() {
  cashEl.textContent = Number(profile.cash).toLocaleString('az-AZ') + ' ₼';
  bankEl.textContent = Number(profile.bank).toLocaleString('az-AZ') + ' ₼';
  jobEl.textContent = profile.job; taskEl.textContent = profile.taskProgress + '/3';
  fuelEl.textContent = Number(profile.fuel ?? 100) + '%';
  document.querySelector('#homeValue').textContent = profile.home || 'Yoxdur';
  document.querySelector('#vehicleValue').textContent = profile.vehicle || 'Boş';
  const achievement=document.querySelector('#achievementValue');if(achievement)achievement.textContent=Number(profile.missionCount||0)+'/10';
  document.querySelector('#homeEnter').disabled=!profile.home;
  document.querySelector('#homeEnter').textContent=isInsideHome?'EVDƏN ÇIX':'EVƏ DAXİL OL';
  document.querySelector('#hairSelect').value = profile.hair;
  document.querySelector('#outfitSelect').value = profile.outfit;
  applyAppearance();
  document.querySelector('#buyVehicle').disabled = !!profile.vehicle;
  document.querySelector('#rentHome').disabled = !!profile.home;
}
async function apiRequest(path, method = 'GET', body = null) {
  const response = await fetch(API_URL + path, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Əməliyyat uğursuz oldu.');
  return data;
}
async function loadFriends() {
  const list = document.querySelector('#friendList');
  if (!list || !token) return;
  try {
    const data = await apiRequest('/api/friends');
    list.replaceChildren();
    const online=new Set((data.online||[]).map(v=>String(v).toLowerCase()));
    for(const username of data.friends){
      const row=document.createElement('div');row.textContent=(online.has(username.toLowerCase())?'🟢 ':'⚪ ')+username+' ';
      const remove=document.createElement('button');remove.type='button';remove.textContent='SİL';remove.onclick=async()=>{try{await apiRequest('/api/friends/'+encodeURIComponent(username),'DELETE');await loadFriends();}catch(e){notify(e.message,'warn');}};
      const dm=document.createElement('button');dm.type='button';dm.textContent='YAZ';dm.onclick=()=>{const input=document.querySelector('#chatInput');input.value='/w '+username+' ';input.focus();};row.append(remove,dm);list.append(row);
    }
    for (const username of data.incoming) {
      const row = document.createElement('div'); row.textContent = 'Sorğu: ' + username + ' ';
      const accept = document.createElement('button'); accept.type = 'button'; accept.textContent = 'QƏBUL ET';
      accept.onclick = async () => {
        try { await apiRequest('/api/friends/accept', 'POST', { username }); await loadFriends(); }
        catch (error) { row.textContent = error.message; }
      };
      const reject=document.createElement('button');reject.type='button';reject.textContent='REDD ET';reject.onclick=async()=>{try{await apiRequest('/api/friends/'+encodeURIComponent(username),'DELETE');await loadFriends();}catch(e){notify(e.message,'warn');}};
      row.append(accept,reject); list.append(row);
    }
    if (!data.friends.length && !data.incoming.length) {
      const empty = document.createElement('div'); empty.textContent = 'Hələ dost yoxdur.'; list.append(empty);
    }
  } catch (error) { list.textContent = error.message; }
}
async function loadProfile() {
  try { const data = await apiRequest('/api/profile'); profile = data.profile; renderProfile(); await selectVehicleModel(profile.selectedVehicle||'default'); await loadMission(); }
  catch (error) { document.querySelector('#taskNotice').textContent = error.message; }
}
async function profileAction(path, method = 'POST', body = null, success = '') {
  const notice = document.querySelector('#taskNotice');
  try {
    const data = await apiRequest(path, method, body);
    profile = data.profile; renderProfile();
    notice.textContent = success || 'Məlumat yadda saxlanıldı.';
  } catch (error) { notice.textContent = error.message; }
}
document.querySelectorAll('[data-job]').forEach(btn => btn.onclick = async () => {
  await profileAction('/api/profile/job', 'PATCH', { job: btn.dataset.job }, 'Peşən seçildi: ' + btn.dataset.job);
  await loadMission();
  document.querySelector('#jobsPanel').classList.add('hidden');
});
document.querySelector('#jobsToggle').onclick = () => document.querySelector('#jobsPanel').classList.toggle('hidden');
let currentMission=null;
async function loadMission(){if(!token)return;try{const data=await apiRequest('/api/missions/current');currentMission=data.mission;const el=document.querySelector('#missionObjective');if(el)el.textContent=data.mission?'Missiya '+data.step+'/'+data.total+': '+data.mission.title:'Missiya üçün əvvəl peşə seç.';}catch{}}
document.querySelector('#taskComplete').onclick=async()=>{
 if(profile.job==='İşsiz'){notify('Əvvəl peşə seç.','warn');return;}
 try{const data=await apiRequest('/api/missions/complete','POST');profile=data.profile;renderProfile();currentMission=data.mission;document.querySelector('#missionObjective').textContent='Missiya '+data.step+'/'+data.total+': '+data.mission.title;notify(data.achievement?'Nailiyyət açıldı: İlk 10 missiya! +'+data.reward+' ₼':'Missiya tamamlandı: +'+data.reward+' ₼','ok');}
 catch(error){notify(error.message,'warn');}
};
document.querySelector('#buyVehicle').onclick = () => profileAction('/api/profile/vehicle/buy', 'POST', null, 'Bakı Sedan qarajına əlavə edildi!');
document.querySelector('#rentHome').onclick = () => profileAction('/api/profile/home/rent', 'POST', null, 'Mərkəz mənzili kirayələndi!');
document.querySelector('#homeEnter').onclick=()=>{
 if(!profile.home)return notify('Əvvəl mənzil kirayələ.','warn');
 isInsideHome=!isInsideHome;homeInterior.setEnabled(isInsideHome);
 if(isInsideHome){if(driving)driveButton.click();player.position.set(70,0,70);camera.target.set(70,1,70);}
 else{player.position.set(48,0,8);camera.target.set(48,1,8);}
 document.querySelector('#homeEnter').textContent=isInsideHome?'EVDƏN ÇIX':'EVƏ DAXİL OL';
};
document.querySelector('#refuel').onclick = () => profileAction('/api/profile/fuel/refill','POST',null,'Yanacaq çəni dolduruldu!');
document.querySelector('#bankToggle').onclick = () => document.querySelector('#bankPanel').classList.toggle('hidden');
async function bankAction(action) {
  const raw = window.prompt(action === 'deposit' ? 'Banka yatırılacaq məbləğ (₼):' : 'Çıxarılacaq məbləğ (₼):');
  if (raw === null) return;
  const amount = Number(raw);
  await profileAction('/api/profile/bank', 'POST', { action, amount }, 'Bank əməliyyatı tamamlandı.');
}
document.querySelector('#depositMoney').onclick = () => bankAction('deposit');
document.querySelector('#withdrawMoney').onclick = () => bankAction('withdraw');
document.querySelector('#hairSelect').onchange = e => profileAction('/api/profile/appearance', 'PATCH', { hair: e.target.value });
document.querySelector('#outfitSelect').onchange = e => profileAction('/api/profile/appearance', 'PATCH', { outfit: e.target.value });
renderProfile();

let dayClock=0,mapTick=0,qualityTick=0,audioEnabled=true,audioContext=null,musicEnabled=false,musicNodes=[];
let currentWeather='clear';const rainDrops=[];const rainMaterial=mat('Rain', [.55,.72,.82],.2);
for(let i=0;i<32;i++){const drop=MeshBuilder.CreateBox('Rain drop '+i,{width:.018,height:.55,depth:.018},scene);drop.material=rainMaterial;drop.isPickable=false;drop.setEnabled(false);rainDrops.push(drop);}
function setWeather(kind){currentWeather=['clear','fog','rain'].includes(kind)?kind:'clear';rainDrops.forEach(d=>d.setEnabled(currentWeather==='rain'));scene.fogDensity=currentWeather==='fog' ? 0.006 : currentWeather==='rain' ? 0.003 : 0.0017;const select=document.querySelector('#weatherSelect');if(select)select.value=currentWeather;localStorage.setItem('azlife_weather',currentWeather);}
const weatherSelect=document.querySelector('#weatherSelect');if(weatherSelect){setWeather(localStorage.getItem('azlife_weather')||'clear');weatherSelect.onchange=()=>setWeather(weatherSelect.value);}
function getAudio(){audioContext||=new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')audioContext.resume();return audioContext;}
function playUiSound(){if(!audioEnabled)return;try{const ctx=getAudio(),o=ctx.createOscillator(),g=ctx.createGain();o.frequency.value=560;g.gain.setValueAtTime(.035,ctx.currentTime);g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.07);o.connect(g);g.connect(ctx.destination);o.start();o.stop(ctx.currentTime+.07);}catch{}}
function startAmbientMusic(){if(musicNodes.length)return;try{const ctx=getAudio(),master=ctx.createGain();master.gain.value=.007;master.connect(ctx.destination);for(const hz of [110,164.81,220]){const o=ctx.createOscillator();o.type='sine';o.frequency.value=hz;o.connect(master);o.start();musicNodes.push(o);}musicNodes.push(master);}catch{}}
function stopAmbientMusic(){for(const node of musicNodes){try{node.stop?.();node.disconnect?.();}catch{}}musicNodes=[];}
document.addEventListener('click',e=>{if(e.target.closest('button'))playUiSound();});
document.querySelector('#audioToggle')?.addEventListener('click',e=>{audioEnabled=!audioEnabled;e.currentTarget.textContent='SƏS EFFEKTİ: '+(audioEnabled?'AÇIQ':'SÖNÜLÜ');});
document.querySelector('#musicToggle')?.addEventListener('click',e=>{musicEnabled=!musicEnabled;if(musicEnabled)startAmbientMusic();else stopAmbientMusic();e.currentTarget.textContent='AMBIENT MUSİQİ: '+(musicEnabled?'AÇIQ':'SÖNÜLÜ');});
document.querySelector('#reportsToggle')?.addEventListener('click',async()=>{try{const data=await apiRequest('/api/moderation/reports');const host=document.querySelector('#reportsList');host.replaceChildren();for(const report of data.reports){const row=document.createElement('div');row.textContent='#'+report.id+' '+(report.reported||'Silinmiş oyunçu')+' — '+report.reason;host.append(row);}if(!data.reports.length)host.textContent='Açıq şikayət yoxdur.';}catch(error){notify(error.message,'warn');}});
const LANGS={
 az:['OYUN MENYUSU','ŞƏHƏR','GÖRÜNÜŞ','ANİMASİYA','QARAJ','AYARLAR','DAXİL OL','QEYDİYYAT','ÇIXIŞ'],
 tr:['OYUN MENÜSÜ','ŞEHİR','GÖRÜNÜM','ANİMASYON','GARAJ','AYARLAR','GİRİŞ YAP','KAYIT OL','ÇIKIŞ'],
 en:['GAME MENU','CITY','APPEARANCE','ANIMATIONS','GARAGE','SETTINGS','LOG IN','REGISTER','LOG OUT'],
 ru:['ИГРОВОЕ МЕНЮ','ГОРОД','ВНЕШНОСТЬ','АНИМАЦИИ','ГАРАЖ','НАСТРОЙКИ','ВОЙТИ','РЕГИСТРАЦИЯ','ВЫЙТИ']
};
function applyLanguage(lang){const t=LANGS[lang]||LANGS.az;document.querySelector('#gameMenu .menu-heading b').textContent=t[0];[...document.querySelectorAll('[data-tab]')].forEach((el,i)=>{if(t[i+1])el.textContent=t[i+1];});document.querySelector('#login').textContent=t[6];document.querySelector('#register').textContent=t[7];document.querySelector('#logout').textContent=t[8];localStorage.setItem('azlife_language',lang);}
const languageSelect=document.querySelector('#languageSelect');if(languageSelect){languageSelect.value=localStorage.getItem('azlife_language')||'az';applyLanguage(languageSelect.value);languageSelect.onchange=()=>applyLanguage(languageSelect.value);}
const mapCanvas = document.querySelector('#minimap'), mapCtx = mapCanvas.getContext('2d');
function drawMinimap() {
  if (!mapCtx) return;
  const w = mapCanvas.width, h = mapCanvas.height;
  mapCtx.clearRect(0, 0, w, h);
  mapCtx.fillStyle = '#142a32'; mapCtx.fillRect(0, 0, w, h);
  mapCtx.strokeStyle = '#91a9a0'; mapCtx.lineWidth = 9;
  mapCtx.beginPath(); mapCtx.moveTo(w/2, 0); mapCtx.lineTo(w/2, h); mapCtx.moveTo(0,h/2); mapCtx.lineTo(w,h/2); mapCtx.stroke();
  mapCtx.strokeStyle = '#d5c9a6'; mapCtx.lineWidth = 1.5;
  for (const [x,y] of [[28,28],[100,28],[28,100],[100,100]]) { mapCtx.strokeRect(x-9,y-8,18,16); }
  const p = driving ? car.position : player.position;
  const px = Math.max(5,Math.min(w-5,w/2+p.x*0.55)), py = Math.max(5,Math.min(h-5,h/2+p.z*0.55));
  mapCtx.fillStyle = '#70e0c0'; mapCtx.beginPath(); mapCtx.arc(px,py,4.5,0,Math.PI*2); mapCtx.fill();
  mapCtx.strokeStyle = '#eafff9'; mapCtx.lineWidth = 1.5; mapCtx.stroke();
  for (const npc of cityNpcs) {
    const nx = Math.max(3, Math.min(w - 3, w / 2 + npc.root.position.x * 0.55));
    const ny = Math.max(3, Math.min(h - 3, h / 2 + npc.root.position.z * 0.55));
    mapCtx.fillStyle = '#f2bd68'; mapCtx.beginPath(); mapCtx.arc(nx, ny, 2.7, 0, Math.PI * 2); mapCtx.fill();
  }
}
function updateDayNight(dt) {
  dayClock = (dayClock + dt / 150) % 1;
  const sunHeight = Math.sin(dayClock * Math.PI * 2 - Math.PI / 2);
  const daylight = Math.max(0.12, (sunHeight + 0.18) / 1.18);
  sun.intensity = 0.22 + daylight * 1.2;
  hemi.intensity = 0.28 + daylight * 0.58;
  const night = 1 - daylight;
  streetLights.forEach(light => { light.intensity = night * 0.9; });
  lampGlow.emissiveColor = new Color3(0.95 * night, 0.52 * night, 0.18 * night);
  scene.clearColor = new Color4(0.055 + daylight*0.42, 0.085 + daylight*0.56, 0.14 + daylight*0.55, 1);
  scene.fogColor = new Color3(0.07 + daylight*0.41, 0.11 + daylight*0.51, 0.17 + daylight*0.49);
  sun.direction = new Vector3(-0.5, -Math.max(0.12, sunHeight), 0.35);
}
engine.runRenderLoop(() => {
  const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
  updateDayNight(dt); readKeyboardGamepad();
  for(const traffic of trafficCars){traffic.root.position.x+=traffic.speed*dt;if(traffic.root.position.x>92)traffic.root.position.x=-92;if(traffic.root.position.x< -92)traffic.root.position.x=92;}
  if(currentWeather==='rain')for(const drop of rainDrops){if(drop.position.y<0)drop.position.set(player.position.x+(Math.random()-.5)*32,13+Math.random()*4,player.position.z+(Math.random()-.5)*32);else{drop.position.x+=dt*1.2;drop.position.y-=dt*15;}}
  qualityTick+=dt;if(qualityTick>5){qualityTick=0;const fps=engine.getFps();if(fps<27){engine.setHardwareScalingLevel(Math.min(2.2,engine.getHardwareScalingLevel()+.25));shadowGenerator.blurKernel=4;}else if(fps>52){engine.setHardwareScalingLevel(Math.max(1,engine.getHardwareScalingLevel()-.1));shadowGenerator.blurKernel=8;}}
  mapTick += dt; if (mapTick > 0.12) { mapTick = 0; drawMinimap(); findNearbyNpc(); }
  for (const npc of cityNpcs) {
    npc.phase += dt * 0.75 * npc.direction;
    if (Math.abs(npc.phase) > npc.span) npc.direction *= -1;
    npc.root.position.x = npc.originX + npc.phase;
    npc.root.position.z = npc.originZ + Math.sin(npc.phase * 1.3) * 0.12;
    npc.root.rotation.y = npc.direction > 0 ? Math.PI / 2 : -Math.PI / 2;
    animateCharacterModel(npc, 'walk', dt);
    const step = Math.sin(npc.phase * 4) * 0.24;
    npc.leftArm.rotation.x = step; npc.rightArm.rotation.x = -step;
    npc.leftLeg.rotation.x = -step * 0.8; npc.rightLeg.rotation.x = step * 0.8;
  }
  for (const [name,ent] of remote) {
    const target=remoteTargets.get(name);
    if(target){Vector3.LerpToRef(ent.root.position,target.position,Math.min(1,dt*9),ent.root.position);let a=target.yaw-ent.root.rotation.y;a=Math.atan2(Math.sin(a),Math.cos(a));ent.root.rotation.y+=a*Math.min(1,dt*10);}
    if(ent.bubble&&performance.now()>ent.bubbleUntil){ent.bubble.dispose(false,true);ent.bubble=null;}
    const previous = ent.lastAnimPosition || ent.root.position;
    const distance = Vector3.Distance(ent.root.position, previous);
    ent.walkTime = (ent.walkTime || 0) + (distance > 0.001 ? dt * 10 : 0);
    const gait = distance > 0.001 ? Math.sin(ent.walkTime) * 0.34 : 0;
    ent.leftArm.rotation.x = gait; ent.rightArm.rotation.x = -gait;
    ent.leftLeg.rotation.x = -gait * 0.8; ent.rightLeg.rotation.x = gait * 0.8;
    ent.lastAnimPosition = ent.root.position.clone();
    const emoteActive = animateEmote(ent, dt);
    if (!emoteActive) animateCharacterModel(ent, distance > 0.001 ? 'walk' : 'idle', dt);
  }
  for(const [name,vehicle] of remoteCars){const target=remoteCarTargets.get(name);if(target){Vector3.LerpToRef(vehicle.root.position,target.position,Math.min(1,dt*9),vehicle.root.position);let a=target.yaw-vehicle.root.rotation.y;a=Math.atan2(Math.sin(a),Math.cos(a));vehicle.root.rotation.y+=a*Math.min(1,dt*10);}}
  if (!document.querySelector('#auth').classList.contains('hidden')) { scene.render(); return; }
  if (driving) {
    // Smooth arcade-physics: gradual acceleration, reverse gear, braking and speed-sensitive steering.
    const throttle = -moveY;
    const forwardLimit = sprinting ? 32 : 25;
    const reverseLimit = 8;
    if (profile.fuel <= 0) {
      carSpeed = Math.max(0, carSpeed - 12 * dt);
    } else if (braking) {
      const brakeForce = 24 * dt;
      carSpeed = Math.abs(carSpeed) <= brakeForce ? 0 : carSpeed - Math.sign(carSpeed) * brakeForce;
    } else if (Math.abs(throttle) > 0.08) {
      const sameDirection = Math.sign(throttle) === Math.sign(carSpeed) || Math.abs(carSpeed) < 0.35;
      const acceleration = sameDirection ? 15 : 25;
      carSpeed += throttle * acceleration * dt;
      carSpeed = Math.max(-reverseLimit, Math.min(forwardLimit, carSpeed));
    } else {
      carSpeed *= Math.pow(0.34, dt);
      if (Math.abs(carSpeed) < 0.06) carSpeed = 0;
    }
    const speedRatio = Math.min(1, Math.abs(carSpeed) / forwardLimit);
    const steering = moveX * Math.min(1, Math.abs(carSpeed) / 2.2);
    const reverseDirection = carSpeed < -0.2 ? -1 : 1;
    carYaw += steering * reverseDirection * dt * (0.55 + speedRatio * 1.15);
    car.rotation.y = carYaw;
    wheels.forEach(w => { if (w.front) w.pivot.rotation.y = steering * 0.42; });
    for (const wheelNode of activeVehicleWheels) {
      wheelNode.rotation.x += carSpeed * dt * 0.55;
      if (/front/i.test(wheelNode.name || '')) wheelNode.rotation.y = steering * 0.28;
    }
    const suspension = Math.sin(performance.now() / 95) * Math.min(0.022, Math.abs(carSpeed) * 0.0007);
    carBody.position.y = 0.78 + suspension;
    const nx = car.position.x - Math.sin(carYaw) * carSpeed * dt, nz = car.position.z - Math.cos(carYaw) * carSpeed * dt;
    const blocked = colliders.some(b => nx + 1.3 > b.minX && nx - 1.3 < b.maxX && nz + 2.3 > b.minZ && nz - 2.3 < b.maxZ);
    if (Math.abs(nx) < 82 && Math.abs(nz) < 82 && !blocked) {
      car.position.x = nx; car.position.z = nz;
    } else {
      carSpeed = 0;
    }
    player.position.copyFrom(car.position); camera.target.copyFrom(player.position);
    wheels.forEach(w => w.roll.rotate(Vector3.Right(), carSpeed * dt * 2));
    speedEl.textContent = selectedVehicleName + ' · ' + Math.round(Math.abs(carSpeed) * 3.6) + ' km/s · ' + profile.fuel + '%';
  } else {
    const a = camera.alpha;
    const forward = new Vector3(-Math.cos(a), 0, -Math.sin(a));
    const right = new Vector3(-forward.z, 0, forward.x);
    const velocity = forward.scale(-moveY).add(right.scale(moveX));
    if (velocity.length() > 1) velocity.normalize();
    const moving = velocity.length() > 0.08;
    if (moving) {
      walkTime += dt * (sprinting ? 13 : 8);
      player.rotation.y = Math.atan2(velocity.x, velocity.z);
    } else walkTime = 0;
    const swing = Math.sin(walkTime) * (sprinting ? 0.62 : 0.38);
    avatar.leftArm.rotation.x = swing; avatar.rightArm.rotation.x = -swing;
    avatar.leftLeg.rotation.x = -swing * 0.8; avatar.rightLeg.rotation.x = swing * 0.8;
    animateCharacterModel(avatar, moving ? (sprinting ? 'run' : 'walk') : 'idle', dt);
    const emoteActive = animateEmote(avatar, dt);
    const speed = sprinting ? 8.5 : 5.2;
    const nx = player.position.x + velocity.x * speed * dt, nz = player.position.z + velocity.z * speed * dt;
    const blocked = (x, z) => colliders.some(b => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
    const minBound=isInsideHome?65:-92,maxBound=isInsideHome?75:92;
    if (nx>minBound&&nx<maxBound&&!blocked(nx, player.position.z)) player.position.x = nx;
    if (nz>minBound&&nz<maxBound&&!blocked(player.position.x, nz)) player.position.z = nz;
    player.position.y += jumpV * dt;
    if (!grounded) { jumpV -= 18 * dt; if (player.position.y <= 0) { player.position.y = 0; jumpV = 0; grounded = true; } }
    camera.target.copyFrom(player.position);
  }
  if (socket?.readyState === 1) {
    sendTimer += dt;
    if (sendTimer > 0.15) {
      sendTimer = 0; const p = driving ? car.position : player.position;
      socket.send(JSON.stringify({type:'position',position:{x:p.x,y:0,z:p.z},driving,vehicleModel:selectedVehicleId,speed:Math.abs(carSpeed),yaw:driving?carYaw:player.rotation.y}));
    }
  }
  scene.render();
});

window.addEventListener('resize', () => engine.resize());
const savedToken = localStorage.getItem('azlife_token');
if (savedToken) {
  token = savedToken; document.querySelector('#auth').classList.add('hidden');
  document.querySelector('#controls').classList.remove('hidden'); document.querySelector('#right').classList.remove('hidden');
  document.querySelector('#appearancePanel').classList.remove('hidden');
  statusEl.textContent = 'SESSİYA BƏRPA EDİLİR...'; loadProfile(); loadFriends(); connectSocket();
}

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {});
