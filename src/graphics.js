import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';

// Screen-space volumetric light: only the HDR sun disc passes the threshold, so buildings block the rays.
const RAYS = {
  uniforms: { tDiffuse: { value: null }, sun: { value: new THREE.Vector2() }, power: { value: 0 } },
  vertexShader: VERT,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 sun; uniform float power; varying vec2 vUv;
  void main(){ vec4 c=texture2D(tDiffuse,vUv); if(power>0.001){ vec2 p=vUv, d=(sun-vUv)/32.0; vec3 s=vec3(0.0); float w=1.0;
  for(int i=0;i<32;i++){ p+=d; vec3 t=texture2D(tDiffuse,p).rgb; s+=clamp(t-1.6,0.0,3.0)*w; w*=0.94; }
  c.rgb+=s*power*0.07; } gl_FragColor=c; }`,
};
// Colour grading + lens (chromatic aberration, vignette)
const LENS = {
  uniforms: { tDiffuse: { value: null }, ca: { value: 0.002 }, time: { value: 0 }, speed: { value: 0 } },
  vertexShader: VERT,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float ca; uniform float time; uniform float speed; varying vec2 vUv;
  void main(){ vec2 d=vUv-0.5; float r=dot(d,d); vec2 o=d*r*ca*4.0;
  vec3 c=vec3(texture2D(tDiffuse,vUv-o).r, texture2D(tDiffuse,vUv).g, texture2D(tDiffuse,vUv+o).b);
  if(speed>0.01){ vec3 b=c; for(int i=1;i<6;i++) b+=texture2D(tDiffuse,vUv-d*r*speed*0.035*float(i)).rgb; c=mix(c,b/6.0,min(r*6.0,1.0)); }
  c+=(fract(sin(dot(vUv*vec2(913.0,527.0)+fract(time),vec2(12.9898,78.233)))*43758.5453)-0.5)*0.025;
  float l=dot(c,vec3(0.299,0.587,0.114)); c=mix(vec3(l),c,1.12); c=(c-0.5)*1.05+0.5;
  c*=mix(vec3(0.96,0.99,1.05),vec3(1.05,1.01,0.95),smoothstep(0.2,0.8,l));
  c*=1.0-smoothstep(0.15,0.55,r)*0.35; gl_FragColor=vec4(c,1.0); }`,
};

// PBR maps derived from the procedural canvas textures
function derive(src, pixel) {
  const img = src.image, w = img.width, h = img.height;
  const a = img.getContext('2d').getImageData(0, 0, w, h).data;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), out = g.createImageData(w, h);
  const lum = (x, y) => { const i = (((y + h) % h) * w + ((x + w) % w)) * 4; return (a[i] + a[i + 1] + a[i + 2]) / 765; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; out.data.set(pixel(a, i, lum, x, y), i);
  }
  g.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = src.wrapS; t.wrapT = src.wrapT; t.repeat.copy(src.repeat); t.anisotropy = 4;
  return t;
}
const normalPixel = (a, i, lum, x, y) => {
  const nx = (lum(x - 1, y) - lum(x + 1, y)) * 2, ny = (lum(x, y + 1) - lum(x, y - 1)) * 2, s = 127 / Math.hypot(nx, ny, 1);
  return [nx * s + 128, ny * s + 128, s + 128, 255];
};
const glassPixel = (a, i) => { const v = a[i + 2] > a[i] + 12 ? 25 : 230; return [v, v, v, 255]; };

export class Graphics {
  constructor(renderer, scene, camera, env, world, quality) {
    Object.assign(this, { renderer, scene, camera, env });
    this.wet = []; this.lastHour = -99; this.v = new THREE.Vector3();
    this.applyPBR();
    this.scatter(world);
    this.lampCones();
    this.bake(world, quality === 'high' ? 2048 : 1024);
    env.sunDisc.material.color.multiplyScalar(6);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.skyScene = new THREE.Scene();
    this.skyScene.add(new THREE.Mesh(env.sky.geometry, env.skyMat));
    this.setQuality(quality);
    this.flash = 0;
    scene.traverse((o) => { if (o.material?.metalness === 0.6 && o.material.roughness === 0.08 && o.material.map) this.sea = o.material; });
  }
  // moving clouds, waves and occasional soft lightning in rain
  weatherFx() {
    const { env } = this, u = env.skyMat.uniforms;
    const now = performance.now() / 1000, dt = Math.min(0.1, now - (this.last || now)); this.last = now;
    const cover = env.weather === 'rain' ? 0.82 : env.weather === 'cloudy' ? 0.68 : 0.32;
    u.time.value = now; u.light.value = 1 - env.night;
    u.cover.value += (cover - u.cover.value) * Math.min(1, dt * 0.35);
    if (this.sea) this.sea.normalMap.offset.copy(this.sea.map.offset).multiplyScalar(3);
    if (env.rainAmount > 0.7 && Math.random() < dt / 14) this.flash = 1;
    this.flash *= Math.exp(-dt * 7);
    this.renderer.toneMappingExposure = 1.12 + this.flash * 0.9;
  }
  applyPBR() {
    const done = new Set();
    this.scene.traverse((o) => {
      for (const m of [].concat(o.material || [])) {
        if (done.has(m) || !m.isMeshStandardMaterial || !m.map?.isCanvasTexture || m.transparent) continue;
        done.add(m);
        m.normalMap = derive(m.map, normalPixel);
        const { width: w, height: h } = m.map.image;
        if (m.emissiveMap) { m.roughnessMap = derive(m.map, glassPixel); m.roughness = 1; m.metalness = 0.12; }
        if (m.metalness === 0.15) { m.roughness = 0.08; m.metalness = 0.6; } // sea
        if ((w === 256 && h === 224) || w === 128) this.wet.push([m, m.roughness]);
        m.needsUpdate = true;
      }
    });
  }
  // Seeded procedural instancing: rooftop units and bushes outside the city walls
  scatter(world) {
    let s = 91; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), k = new THREE.Vector3();
    const add = (geo, color, list, rough, metal) => {
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, flatShading: true }), list.length);
      list.forEach(([x, y, z, sc], i) => mesh.setMatrixAt(i, m.compose(p.set(x, y, z), q.setFromAxisAngle(k.set(0, 1, 0), r() * 6.28), k.setScalar(sc))));
      mesh.castShadow = mesh.receiveShadow = true; this.scene.add(mesh);
    };
    const units = [], bushes = [];
    for (const b of world.rects.buildings) {
      if (!b.h) continue;
      for (let i = 0; i < 4; i++) { const sc = 0.6 + r() * 0.6; units.push([b.cx + (r() - 0.5) * (b.w - 3), b.top + 0.45 * sc, b.cz + (r() - 0.5) * (b.d - 3), sc]); }
    }
    for (let i = 0; i < 700; i++) {
      const side = r() < 0.5 ? -1 : 1, south = r() < 0.33;
      const x = south ? (r() - 0.5) * 340 : side * (140 + r() * 45), z = south ? 140 + r() * 45 : -110 + r() * 290;
      const sc = 0.4 + r() * 1.1; bushes.push([x, sc * 0.5, z, sc]);
    }
    add(new THREE.BoxGeometry(1.6, 0.9, 1.2), 0xaeb4ba, units, 0.35, 0.7);
    add(new THREE.IcosahedronGeometry(0.9, 1), 0x587a36, bushes, 0.95, 0);
  }
  // Light cones under street lamps, visible at night
  lampCones() {
    let heads; this.scene.traverse((o) => { if (o.isInstancedMesh && o.material === this.env.lampMat) heads = o; });
    if (!heads) return;
    const geo = new THREE.ConeGeometry(3.4, 7, 20, 1, true); geo.translate(0, 3.6, 0);
    this.coneMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { power: { value: 0 } },
      vertexShader: 'varying float vY; varying float vF; void main(){ vY=position.y/7.1; vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.0); vF=abs(dot(normalize(mat3(modelViewMatrix)*normal),normalize(-p.xyz))); gl_Position=projectionMatrix*p; }',
      fragmentShader: 'uniform float power; varying float vY; varying float vF; void main(){ gl_FragColor=vec4(1.0,0.82,0.5, power*vY*vY*vF*vF*0.35); }',
    });
    this.cones = new THREE.InstancedMesh(geo, this.coneMat, heads.count);
    const m = new THREE.Matrix4();
    for (let i = 0; i < heads.count; i++) { heads.getMatrixAt(i, m); this.cones.setMatrixAt(i, m); }
    this.scene.add(this.cones);
  }
  // Light baked once at load: contact shadows round buildings, warm pools under lamps
  bake(world, N) {
    const S = 320, k = N / S;
    const layer = (draw, y, extra) => {
      const c = document.createElement('canvas'); c.width = c.height = N;
      draw(c.getContext('2d'));
      const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, ...extra });
      mat.map.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(S, S), mat);
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = y; this.scene.add(mesh);
      return mesh;
    };
    const top = Math.max(0, ...world.rects.buildings.map((b) => b.top - b.h || 0));
    layer((g) => {
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 2.5 * k; g.shadowOffsetX = N; g.fillStyle = '#000';
      for (const b of world.rects.buildings) g.fillRect((b.cx - b.w / 2 + S / 2) * k - N, (b.cz - b.d / 2 + S / 2) * k, b.w * k, b.d * k);
    }, top + 0.02);
    if (!this.cones) return;
    const m = new THREE.Matrix4(), p = new THREE.Vector3();
    this.pools = layer((g) => {
      for (let i = 0; i < this.cones.count; i++) {
        this.cones.getMatrixAt(i, m); p.setFromMatrixPosition(m);
        const x = (p.x + S / 2) * k, z = (p.z + S / 2) * k, r = 7 * k;
        const grad = g.createRadialGradient(x, z, 0, x, z, r);
        grad.addColorStop(0, 'rgba(255,200,120,0.55)'); grad.addColorStop(1, 'rgba(255,200,120,0)');
        g.fillStyle = grad; g.fillRect(x - r, z - r, r * 2, r * 2);
      }
    }, top + 0.03, { blending: THREE.AdditiveBlending, opacity: 0 });
  }
  setQuality(q) {
    this.composer?.passes.forEach((p) => p.dispose?.());
    this.composer?.dispose(); this.composer = null;
    if (q === 'low') return;
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q === 'high' ? 4 : 2 });
    const c = this.composer = new EffectComposer(this.renderer, target);
    this.rays = new ShaderPass(RAYS);
    const lens = this.lens = new ShaderPass(LENS); lens.uniforms.ca.value = q === 'high' ? 0.004 : 0;
    c.addPass(new RenderPass(this.scene, this.camera));
    if (q === 'high') {
      // ambient occlusion: soft contact shadows where surfaces meet
      const ao = new GTAOPass(this.scene, this.camera, innerWidth, innerHeight);
      ao.updateGtaoMaterial({ radius: 1.2, thickness: 1.5, samples: 12 });
      ao.blendIntensity = 0.9;
      const hide = ao.overrideVisibility.bind(ao);
      ao.overrideVisibility = () => { hide(); this.scene.traverse((o) => { if (o.material && (o.material.transparent || o.material.depthWrite === false)) o.visible = false; }); };
      c.addPass(ao);
    }
    c.addPass(this.rays);
    c.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), q === 'high' ? 0.45 : 0.32, 0.45, 1.05));
    c.addPass(new OutputPass());
    c.addPass(lens);
    this.resize();
  }
  resize() {
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(innerWidth, innerHeight);
  }
  render(hour, speed = 0) {
    const { env, camera } = this;
    this.weatherFx();
    // reflections follow the sky: rebuild only when the light has changed
    if (Math.abs(hour - this.lastHour) > 0.25) {
      this.lastHour = hour;
      const old = this.envRT;
      this.envRT = this.pmrem.fromScene(this.skyScene, 0, 0.1, 1000);
      this.scene.environment = this.envRT.texture; old?.dispose();
    }
    this.scene.environmentIntensity = 0.25 + 0.55 * (1 - env.night);
    for (const [m, base] of this.wet) m.roughness = base * (1 - 0.75 * env.rainAmount);
    if (this.coneMat) { this.coneMat.uniforms.power.value = env.night; this.cones.visible = env.night > 0.05; }
    if (this.pools) { this.pools.material.opacity = env.night; this.pools.visible = env.night > 0.05; }
    if (!this.composer) return this.renderer.render(this.scene, camera);
    camera.updateMatrixWorld();
    const v = this.v.copy(env.sunDisc.position).project(camera);
    const inView = env.sunDisc.visible && v.z < 1 && Math.abs(v.x) < 1.4 && Math.abs(v.y) < 1.4;
    this.rays.uniforms.sun.value.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
    this.rays.uniforms.power.value = inView ? (1 - env.night) * (1 - env.rainAmount) : 0;
    this.lens.uniforms.time.value = performance.now() / 1000;
    this.lens.uniforms.speed.value = Math.min(1, Math.max(0, (speed - 12) / 25));
    this.composer.render();
  }
}
