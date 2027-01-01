import * as THREE from 'three';

const KEYS = [
  // hour, top, bottom(fog), sunColor, sunInt, hemiInt, night
  [0,    0x050816, 0x0b1230, 0xaabbff, 0.0, 0.55, 1.0],
  [5,    0x0a1030, 0x252a4a, 0xaabbff, 0.0, 0.6, 0.92],
  [6.3,  0x4a6fa5, 0xf2a46b, 0xffb070, 1.8, 0.8, 0.35],
  [8.5,  0x4f94dd, 0xcfe4f2, 0xfff0d8, 3.0, 1.0, 0.0],
  [16.5, 0x4f94dd, 0xcfe4f2, 0xfff0d8, 3.0, 1.0, 0.0],
  [18.8, 0x3a4f8a, 0xf08a4b, 0xffa060, 1.9, 0.85, 0.3],
  [20.4, 0x0e1432, 0x2b2a4e, 0xaabbff, 0.0, 0.6, 0.88],
  [24,   0x050816, 0x0b1230, 0xaabbff, 0.0, 0.55, 1.0],
].map(([h, a, b, c, d, e, f]) => ({ h, top: new THREE.Color(a), bot: new THREE.Color(b), sun: new THREE.Color(c), si: d, hi: e, n: f }));

export class Environment {
  constructor(scene, renderer, quality) {
    this.scene = scene; this.renderer = renderer;
    this.night = 0;
    scene.fog = new THREE.Fog(0xcfe4f2, 90, 560);

    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x6a5f4a, 1.1);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
    this.sun.castShadow = true;
    scene.add(this.sun, this.sun.target);
    this.moon = new THREE.DirectionalLight(0x8aa4ff, 0.0);
    scene.add(this.moon, this.moon.target);
    this.setQuality(quality);

    // sky dome
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x4f94dd) }, bot: { value: new THREE.Color(0xcfe4f2) }, time: { value: 0 }, cover: { value: 0.3 }, light: { value: 1 } },
      vertexShader: 'varying float vH; varying vec3 vD; void main(){ vD = normalize(position); vH = vD.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} ',
      fragmentShader: `uniform vec3 top; uniform vec3 bot; uniform float time; uniform float cover; uniform float light; varying float vH; varying vec3 vD;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){ float t = clamp(pow(max(vH,0.0),0.55),0.0,1.0); vec3 c = mix(bot,top,t);
        vec2 p = vD.xz/(max(vH,0.0)+0.15)*1.6 + time*0.012; float v=0.0, a=0.5;
        for(int i=0;i<4;i++){ v+=a*n(p); p*=2.1; a*=0.5; }
        float k = smoothstep(1.0-cover, 1.25-cover, v) * smoothstep(0.02,0.2,vH);
        c = mix(c, mix(bot*1.15, vec3(1.0,0.98,0.95), light*(1.0-cover*0.5)), k*0.85);
        gl_FragColor = vec4(c,1.0); }`
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 14), this.skyMat);
    this.sky.renderOrder = -10; this.sky.frustumCulled = false;
    scene.add(this.sky);

    // stars
    const N = 450, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random(), v = Math.random() * 0.95 + 0.05, th = u * Math.PI * 2, ph = Math.acos(v);
      pos[i * 3] = 800 * Math.sin(ph) * Math.cos(th); pos[i * 3 + 1] = 800 * Math.cos(ph); pos[i * 3 + 2] = 800 * Math.sin(ph) * Math.sin(th);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.stars.frustumCulled = false; this.stars.renderOrder = -9;
    scene.add(this.stars);

    // sun & moon discs
    const mk = (c, r) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: c, fog: false, depthWrite: false })); m.frustumCulled = false; m.renderOrder = -8; scene.add(m); return m; };
    this.sunDisc = mk(0xfff3c4, 28); this.moonDisc = mk(0xdfe8ff, 18);

    this.facadeMats = []; this.glowMats = []; this.lampMat = null;
    this._c1 = new THREE.Color();

    // Lightweight local rain follows the camera for mobile-friendly rendering.
    this.weather = 'clear'; this.rainAmount = 0; this.rainTarget = 0;
    this.rainGeo = new THREE.BufferGeometry();
    this.rainCount = quality === 'low' ? 180 : quality === 'med' ? 360 : 560;
    this.rainPositions = new Float32Array(this.rainCount * 2 * 3);
    for (let i = 0; i < this.rainCount; i++) {
      const x = (Math.random() - 0.5) * 150, y = Math.random() * 85, z = (Math.random() - 0.5) * 150;
      const k = i * 6;
      this.rainPositions[k] = x; this.rainPositions[k + 1] = y; this.rainPositions[k + 2] = z;
      this.rainPositions[k + 3] = x + 0.45; this.rainPositions[k + 4] = y + 2.8; this.rainPositions[k + 5] = z + 0.18;
    }
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: 0x9fc9e8, transparent: true, opacity: 0, depthWrite: false });
    this.rain = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rain.frustumCulled = false; this.rain.renderOrder = 5; scene.add(this.rain);
  }
  setQuality(q) {
    const on = q !== 'low';
    this.renderer.shadowMap.enabled = on;
    this.renderer.shadowMap.type = q === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    const size = q === 'high' ? 2048 : q === 'med' ? 1024 : 512;
    this.sun.shadow.mapSize.set(size, size);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    const s = this.sun.shadow.camera; s.left = -82; s.right = 82; s.top = 82; s.bottom = -82; s.near = 1; s.far = 420; s.updateProjectionMatrix();
    this.sun.shadow.radius = q === 'high' ? 4 : q === 'med' ? 2 : 1;
    this.sun.shadow.bias = -0.00025; this.sun.shadow.normalBias = 0.035;
    this.scene.traverse((o) => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach((x) => (x.needsUpdate = true)); } });
  }
  setWeather(type) {
    if (!['clear', 'cloudy', 'rain'].includes(type)) return;
    this.weather = type;
    this.rainTarget = type === 'rain' ? 1 : 0;
  }
  updateWeather(dt, camPos) {
    this.rainAmount += (this.rainTarget - this.rainAmount) * Math.min(1, dt * 0.35);
    this.rain.visible = this.rainAmount > 0.015;
    this.rainMat.opacity = this.rainAmount * 0.62;
    if (!this.rain.visible) return;
    this.rain.position.copy(camPos);
    for (let i = 0; i < this.rainCount; i++) {
      const k = i * 6;
      this.rainPositions[k + 1] -= dt * 72;
      this.rainPositions[k + 4] -= dt * 72;
      this.rainPositions[k] += dt * 9; this.rainPositions[k + 3] += dt * 9;
      this.rainPositions[k + 2] += dt * 3; this.rainPositions[k + 5] += dt * 3;
      if (this.rainPositions[k + 1] < -4) {
        const x = (Math.random() - 0.5) * 150, y = 55 + Math.random() * 35, z = (Math.random() - 0.5) * 150;
        this.rainPositions[k] = x; this.rainPositions[k + 1] = y; this.rainPositions[k + 2] = z;
        this.rainPositions[k + 3] = x + 0.45; this.rainPositions[k + 4] = y + 2.8; this.rainPositions[k + 5] = z + 0.18;
      }
    }
    this.rainGeo.attributes.position.needsUpdate = true;
  }
  update(hour, center, camPos) {
    let a = KEYS[0], b = KEYS[1];
    for (let i = 0; i < KEYS.length - 1; i++) if (hour >= KEYS[i].h && hour <= KEYS[i + 1].h) { a = KEYS[i]; b = KEYS[i + 1]; break; }
    const t = (hour - a.h) / Math.max(0.0001, b.h - a.h), s = t * t * (3 - 2 * t);
    this.skyMat.uniforms.top.value.copy(a.top).lerp(b.top, s);
    this.skyMat.uniforms.bot.value.copy(a.bot).lerp(b.bot, s);
    this.scene.fog.color.copy(this.skyMat.uniforms.bot.value);
    const rain = this.weather === 'rain' ? 1 : 0;
    const cloudy = this.weather === 'cloudy' ? 1 : 0;
    this.scene.fog.near = 90 - rain * 42 - cloudy * 12;
    this.scene.fog.far = 560 - rain * 245 - cloudy * 80;
    this.sun.color.copy(a.sun).lerp(b.sun, s);
    const sunBase = a.si + (b.si - a.si) * s;
    this.hemi.intensity = a.hi + (b.hi - a.hi) * s;
    this.hemi.color.copy(this._c1.set(0xcfe6ff).lerp(this.skyMat.uniforms.top.value, 0.25));
    this.night = a.n + (b.n - a.n) * s;
    this.scene.environmentIntensity = 0.14 + 0.4 * (1 - this.night);

    const ang = (hour - 6) / 12 * Math.PI;
    const elev = Math.sin(ang);
    const dir = new THREE.Vector3(Math.cos(ang) * 0.85, Math.max(elev, 0.02), 0.45).normalize();
    this.sun.intensity = sunBase * Math.min(1, Math.max(0, elev * 3));
    this.sun.position.copy(center).addScaledVector(dir, 130);
    this.sun.target.position.copy(center);
    // moon opposite
    const mdir = new THREE.Vector3(-Math.cos(ang) * 0.85, Math.max(-elev, 0.15), -0.4).normalize();
    this.moon.intensity = this.night * 0.55;
    this.moon.position.copy(center).addScaledVector(mdir, 100); this.moon.target.position.copy(center);

    this.sky.position.copy(camPos); this.stars.position.copy(camPos);
    this.stars.material.opacity = Math.min(1, Math.max(0, (this.night - 0.55) * 2.5));
    const sd = new THREE.Vector3(Math.cos(ang) * 0.85, elev, 0.45).normalize();
    this.sunDisc.position.copy(camPos).addScaledVector(sd, 780); this.sunDisc.visible = elev > -0.05;
    const md = new THREE.Vector3(-Math.cos(ang) * 0.85, -elev, -0.4).normalize();
    this.moonDisc.position.copy(camPos).addScaledVector(md, 780); this.moonDisc.visible = -elev > -0.05 && this.night > 0.4;

    for (const m of this.facadeMats) m.emissiveIntensity = this.night * 1.5;
    if (this.lampMat) this.lampMat.emissiveIntensity = this.night * 3;
  }
}
