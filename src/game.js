import * as THREE from 'three';
import { Graphics } from './graphics.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Environment } from './env.js';
import { buildWorld, R } from './world.js';
import { Character, SKINS, HAIRS, SHIRTS, PANTS, HAIR_STYLES, randomLook, normalizeLook } from './character.js';
import { post } from './api.js';
import { Car, CAR_SPECS, wrap } from './vehicles.js';
import { spawnPeds, spawnTraffic, addBubble, updateBubbles, PED_LINES } from './npcs.js';
import { input, consume } from './input.js';
import * as UI from './ui.js';
import { initAudio, engine, horn, setVolume, sfx } from './audio.js';
import { playerMenu } from './physical.js';
import { goDown } from './ems.js';
import { handlePOI, openPhone, applyProfile } from './rp.js';

const SAVE_KEY = 'azerplife_save_v1', SET_KEY = 'azerplife_settings_v1';
const FIN_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const cleanPersonName = (v) => String(v ?? '').replace(/[^\p{L}\p{M}\s'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);

export function defaultState() {
  let fin = ''; for (let i = 0; i < 7; i++) fin += FIN_CHARS[Math.floor(Math.random() * FIN_CHARS.length)];
  return { name: '', surname: '', age: 25, look: normalizeLook({ gender: 'male', skin: 3, hair: 0, shirt: SHIRTS[1], pants: PANTS[0] }),
    cash: 1250, bank: 0, ownedVehicles: [], serverJob: 'İşsiz', health: 100, hunger: 90, thirst: 90, energy: 90, license: false, hour: 9, cars: [],
    stats: { rides: 0, parcels: 0, earned: 0 }, fin, created: Date.now(), job: null, pos: null };
}

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.settings = Object.assign({ quality: 'med', volume: 0.7, sens: 1 }, this.loadJSON(SET_KEY));
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.scene = new THREE.Scene();
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.info.autoReset = true;
    this.camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.15, 1800);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.env = new Environment(this.scene, this.renderer, this.settings.quality);
    this.world = buildWorld(this.scene, this.env);
    this.applyQuality(this.settings.quality);
    setVolume(this.settings.volume);

    this.mode = 'menu'; this.t = 0; this.hour = 17.8; this.S = null;
    this.cam = { yaw: 0.6, pitch: 0.35, pos: new THREE.Vector3(0, 20, 60), look: new THREE.Vector3() };
    this.player = { char: null, heading: 0, speed: 0, car: null };
    this.cars = []; this.companyCar = null; this.mission = null; this.target = null; this.targetMarker = null;
    this.adm = {}; this.nearPOI = null; this.nearCar = null; this.nearPed = null;
    this.hudTimer = 0; this.saveTimer = 0; this.fuelWarned = false;
    this.weatherTimer = 0; this.weatherIndex = 0; this.env.setWeather('clear');
    this.peds = spawnPeds(this.scene, this.world, this.settings.quality === 'low' ? 12 : 20);
    this.traffic = spawnTraffic(this.scene, this.world, this.settings.quality === 'low' ? 5 : 8);
    this.headlights = [0, 1].map(() => { const l = new THREE.SpotLight(0xfff0cc, 0, 55, 0.5, 0.55, 1.6); this.scene.add(l, l.target); return l; });
    this.gfx = new Graphics(this.renderer, this.scene, this.camera, this.env, this.world, this.settings.quality);
    this.chatOpen = false;
    addEventListener('resize', () => this.resize()); this.resize();
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.save(); });
  }

  loadJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
  hasSave() { return !!this.loadJSON(SAVE_KEY); }
  saveSettings() { try { localStorage.setItem(SET_KEY, JSON.stringify(this.settings)); } catch {} }

  applyQuality(q) {
    this.settings.quality = q;
    const dpr = window.devicePixelRatio || 1;
    const cap = q === 'high' ? 1.75 : q === 'med' ? 1.25 : 1;
    this.renderer.setPixelRatio(Math.min(dpr, cap));
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.env.setQuality(q);
    this.gfx?.setQuality(q);
    this.saveSettings();
  }
  resize() {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.gfx?.resize();
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
  }

  // ---------- state / save ----------
  save() {
    if (!this.S || this.mode !== 'play') return;
    const S = this.S, p = this.player;
    S.pos = { x: p.char.root.position.x, z: p.char.root.position.z, h: p.heading };
    S.cars = this.cars.filter((c) => c.owned).map((c) => ({ id: c.id, fuel: c.fuel, x: c.pos.x, z: c.pos.z, h: c.h }));
    S.hour = this.hour;
    const own = this.cars.find((c) => c.owned);
    if (own) S.fuelPct = Math.round(own.fuel / own.spec.tank * 100);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch {}
  }
  wipe() { try { localStorage.removeItem(SAVE_KEY); } catch {} }

  attachPlayer(look) {
    if (this.player.char) { this.scene.remove(this.player.char.root); }
    this.player.char = new Character(normalizeLook(look));
    this.scene.add(this.player.char.root);
  }
  spawnOwnedCar(entry) {
    const c = new Car(entry.id, this.scene); c.owned = true; c.fuel = entry.fuel ?? c.spec.tank; c.place(entry.x, entry.z, entry.h); this.cars.push(c); return c;
  }
  clearCars() { for (const c of this.cars) this.scene.remove(c.obj); this.cars = []; this.companyCar = null; }

  beginGame(S, fresh) {
    S.name = cleanPersonName(S.name);
    S.surname = cleanPersonName(S.surname);
    S.look = normalizeLook(S.look);
    this.S = S; this.clearCars(); this.cancelMission(true); this.cancelFactionMission(true);
    this.attachPlayer(S.look);
    const sp = this.world.spawn.home;
    const pos = (!fresh && S.pos) ? S.pos : { x: sp.x, z: sp.z, h: sp.h };
    this.player.char.root.position.set(pos.x, this.world.groundHeight(pos.x, pos.z), pos.z); this.player.heading = pos.h; this.player.char.root.rotation.y = pos.h;
    this.player.car = null; this.player.char.root.visible = true;
    for (const e of S.cars || []) {
      const spec = CAR_SPECS[e.id]; if (!spec) continue;
      const d = this.world.spawn.dealer, ok = Number.isFinite(Number(e.x)) && Number.isFinite(Number(e.z));
      this.spawnOwnedCar({ id: e.id, x: ok ? e.x : d.x, z: ok ? e.z : d.z, h: ok ? e.h : d.h, fuel: S.fuelPct != null ? spec.tank * S.fuelPct / 100 : e.fuel });
    }
    if ((S.ownedVehicles || []).length && !this.cars.some((c) => c.owned)) {
      const id = S.selectedVehicle || S.ownedVehicles[0], spec = CAR_SPECS[id], d = this.world.spawn.dealer;
      if (spec) this.spawnOwnedCar({ id, x: d.x, z: d.z, h: d.h, fuel: spec.tank * (S.fuelPct ?? 100) / 100 });
    }
    this.hour = S.hour ?? 9;
    this.cam.yaw = pos.h + Math.PI; this.cam.pitch = 0.3;
    this.camera.position.set(pos.x - Math.sin(pos.h) * 4.2, 2.6, pos.z - Math.cos(pos.h) * 4.2);
    this.setMode('play');
    UI.toast(fresh ? `Xoş gəldin, ${S.name}! Evinin qarşısındasan.` : `Yenidən xoş gəldin, ${S.name}!`, 'ok');
    if (fresh) setTimeout(() => UI.toast('📍 Xəritədəki rəngli dairələrə yaxınlaş və əlaqə düyməsini bas.'), 1800);
  }

  setMode(m) {
    this.mode = m;
    UI.show('menu', m === 'menu'); UI.show('creator', m === 'creator');
    UI.show('hud', m === 'play'); UI.show('controls', m === 'play');
    if (m === 'play') this.updateControlsVisibility();
  }
  updateControlsVisibility() {
    const inCar = !!this.player.car;
    UI.show('footBtns', !inCar); UI.show('carBtns', inCar);
  }

  // ---------- creator ----------
  openCreator() {
    this.draft = { name: '', surname: '', age: 25, look: normalizeLook({ gender: 'male', skin: 3, hair: 0, shirt: SHIRTS[1], pants: PANTS[0] }) };
    this.attachPlayer(this.draft.look);
    this.previewPos = new THREE.Vector3(0, 0.15, -52);
    const c = this.player.char.root; c.position.copy(this.previewPos); c.rotation.y = Math.PI * 0.1;
    this.player.char.locomote(0);
    this.setMode('creator'); this.hour = 16.5;
    const L = this.draft.look, ch = this.player.char;
    const redraw = () => ch.setLook(L);
    const paint = () => {
      UI.swatches(UI.$('swSkin'), SKINS, L.skin, (i) => { L.skin = i; redraw(); paint(); }, false);
      UI.swatches(UI.$('swHair'), HAIRS, L.hair, (i) => { L.hair = i; redraw(); paint(); }, false);
      UI.swatches(UI.$('swShirt'), SHIRTS, L.shirt, (v) => { L.shirt = v; redraw(); });
      UI.swatches(UI.$('swPants'), PANTS, L.pants, (v) => { L.pants = v; redraw(); });
      [['swSkin', SKINS], ['swHair', HAIRS]].forEach(([id, arr]) => UI.$(id).querySelectorAll('i').forEach((el, i) => { el.style.background = `rgb(${arr[i].map((c) => Math.round(Math.pow(Math.min(1, c * (id === 'swSkin' ? 1.9 : 3)), 1 / 2.2) * 255)).join(',')})`; }));
      UI.$('btnGenderM').classList.toggle('on', L.gender === 'male'); UI.$('btnGenderF').classList.toggle('on', L.gender === 'female');
      UI.show('hairStyleBox', L.gender === 'female');
      const row = UI.$('hairStyleRow'); row.innerHTML = '';
      for (const [key, label] of HAIR_STYLES) { const bt = UI.h('button', 'btn small' + (L.hairStyle === key ? ' on' : ''), label); bt.onclick = () => { L.hairStyle = key; redraw(); paint(); }; row.appendChild(bt); }
    };
    const setGender = (gender) => { L.gender = gender; L.hairStyle = gender === 'female' ? 'long' : 'short'; redraw(); paint(); };
    UI.$('btnGenderM').onclick = () => setGender('male'); UI.$('btnGenderF').onclick = () => setGender('female');
    paint();
    UI.$('inJacket').checked = false; UI.$('inName').value = ''; UI.$('inSurname').value = ''; UI.$('inAge').value = 25; UI.$('ageVal').textContent = 25;
  }
  finishCreator() {
    const name = cleanPersonName(UI.$('inName').value), surname = cleanPersonName(UI.$('inSurname').value);
    if (name.length < 2 || surname.length < 2) { UI.toast('Ad və soyad ən azı 2 hərf olmalıdır; yalnız hərflərdən istifadə et.', 'err'); return false; }
    const S = defaultState(); S.name = name; S.surname = surname; S.age = +UI.$('inAge').value; S.look = normalizeLook({ ...this.draft.look, jacket: UI.$('inJacket').checked, uniform: null });
    this.wipe(); this.beginGame(S, true); this.save(); return true;
  }

  // ---------- helpers for RP layer ----------
  pay(amount) { if (this.S.cash < amount - 1e-6) { UI.toast('Kifayət qədər nağd pulun yoxdur.', 'err'); return false; } this.S.cash -= amount; sfx.buy(); return true; }
  earn(amount, msg) { this.S.cash += amount; this.S.stats.earned += amount; UI.toast(`${msg} +₼ ${UI.fmt(amount)}`, 'money'); }
  /** Taksi/kuryer gəliri YALNIZ server təsdiq etdikdə verilir (əvvəl yalnız lokal idi və yenidən girişdə itirdi). */
  async serverPayout(kind, from, to, msg) {
    if (!window.__multiplayer?.connected) { UI.toast('Gəlir üçün multiplayer serverə qoşulu olmalısan.', 'err'); return false; }
    try {
      const before = this.S.cash, out = await post('/api/jobs/payout', { kind, from: { x: from.x, z: from.z }, to: { x: to.x, z: to.z } });
      applyProfile(this, out.profile); this.S.stats.earned += out.fare;
      UI.toast(`${msg} +₼ ${UI.fmt(this.S.cash - before)}`, 'money'); this.save(); return true;
    } catch (error) { UI.toast(error.message, 'err'); return false; }
  }
  announceLook() { window.__multiplayer?.sendLook(); this.save(); }
  /** Server növbəni təsdiq etdikdən sonra uniformanı tətbiq edir. */
  applyDuty(uniform) {
    if (!this.S || !this.player.char) return;
    this.S.look = { ...this.S.look, uniform: uniform || null };
    this.player.char.applyUniform(uniform || null);
  }
  startFactionMission() {
    this.factionMission = { active: true, busy: false, wait: 0, mission: null, step: 0, total: 0 };
    this.cancelMission(true); this.refreshFactionMission();
  }
  cancelFactionMission(silent) {
    if (!this.factionMission?.active) { this.factionMission = null; return; }
    this.factionMission = null; this.clearTarget(); UI.setJobBanner('');
    if (!silent) UI.toast('Missiya dayandırıldı.');
  }
  async refreshFactionMission() {
    const fm = this.factionMission; if (!fm) return;
    try {
      const d = await (await import('./api.js')).api('/api/missions/current');
      if (!this.factionMission) return;
      if (!d.eligible) { UI.toast(d.reason || 'Missiya yoxdur.', 'err'); this.cancelFactionMission(true); return; }
      Object.assign(fm, { mission: d.mission, step: d.step, total: d.total, radius: d.radius || 10 });
      this.setTarget(d.mission.x, d.mission.z);
    } catch (error) { UI.toast(error.message, 'err'); this.cancelFactionMission(true); }
  }
  async updateFactionMission(dt) {
    const fm = this.factionMission; if (!fm?.active || !fm.mission) return;
    const p = this.player, pos = p.car ? p.car.pos : p.char.root.position, d = dist2(pos, fm.mission);
    UI.setJobBanner(`🎯 ${fm.mission.title} · ${fm.step}/${fm.total} · ${Math.round(d)} m`);
    fm.wait -= dt;
    if (d < (fm.radius || 10) - 3 && !fm.busy && fm.wait <= 0 && Math.abs(p.car ? p.car.speed : 0) < 6) {
      fm.busy = true;
      try {
        const out = await post('/api/missions/complete');
        applyProfile(this, out.profile); UI.toast(`✅ Missiya tamamlandı +₼ ${UI.fmt(out.reward)}${out.achievement ? ' · 🏆 Nailiyyət!' : ''}`, 'money');
        Object.assign(fm, { mission: out.mission, step: out.step, total: out.total, wait: 2 }); this.setTarget(out.mission.x, out.mission.z); this.save();
      } catch (error) { UI.toast(error.message, 'err'); fm.wait = 6; }
      fm.busy = false;
    }
  }
  fadeThen(fn, text = '') {
    const f = UI.$('fade'); f.textContent = text; f.classList.add('on');
    setTimeout(() => { fn(); setTimeout(() => f.classList.remove('on'), 500); }, 700);
  }
  setTarget(x, z) {
    if (!this.targetMarker) this.targetMarker = this.world.createMarker(x, z, 0xffd400);
    this.targetMarker.position.set(x, 0, z); this.targetMarker.userData.always = true; this.target = { x, z };
  }
  clearTarget() { if (this.targetMarker) { this.targetMarker.userData.always = false; this.targetMarker.position.set(0, -500, 0); } this.target = null; }
  cancelMission(silent) {
    const m = this.mission;
    if (m && m.ped) { this.scene.remove(m.ped.root); }
    this.mission = null; this.clearTarget(); if (this.S) this.S.job = null; UI.setJobBanner('');
    if (!silent) UI.toast('İş dayandırıldı.');
  }

  // ---------- mission logic ----------
  startTaxi() {
    const S = this.S;
    if (!S.license) { UI.toast('Taksi üçün sürücülük vəsiqəsi lazımdır (Vətəndaş Xidməti).', 'err'); return; }
    if (!this.companyCar) {
      const c = new Car('modern', this.scene); c.company = true; c.addRoofSign('TAKSİ');
      const sp = this.world.spawn.taxi; c.place(sp.x, sp.z, sp.h); this.cars.push(c); this.companyCar = c;
    }
    this.cancelMission(true); this.cancelFactionMission(true); S.job = 'taxi'; UI.toast('🚕 Növbə başladı! Şirkət taksisinə min.', 'ok'); this.nextRide();
  }
  nextRide() {
    const nodes = this.world.pedNodes; let a, b, g = 0;
    do { a = nodes[Math.floor(Math.random() * nodes.length)]; b = nodes[Math.floor(Math.random() * nodes.length)]; g++; } while ((dist2(a, b) < 110 || dist2(a, b) > 270) && g < 200);
    const ped = new Character(randomLook()); ped.root.position.set(a.x, 0.15, a.z); ped.root.rotation.y = Math.random() * 6; this.scene.add(ped.root); ped.wave();
    this.mission = { type: 'taxi', stage: 'pickup', from: a, to: b, ped, timer: 0 };
    this.setTarget(a.x, a.z);
  }
  /** Marşrut taksisi: 5 dayanacaqlı dövrə, hər dayanacaq üçün server ödəniş edir. */
  startRoute() {
    if (!this.S.license) { UI.toast('Marşrut üçün sürücülük vəsiqəsi lazımdır.', 'err'); return; }
    if (!this.companyCar) {
      const c = new Car('modern', this.scene); c.company = true; c.addRoofSign('MARŞRUT');
      const sp = this.world.spawn.taxi; c.place(sp.x, sp.z, sp.h); this.cars.push(c); this.companyCar = c;
    }
    this.cancelMission(true); this.cancelFactionMission(true);
    const stops = [[39, 39], [39, -39], [-39, -39], [-39, 39], [39, 39]].map(([x, z]) => ({ x, z }));
    this.mission = { type: 'route', stops, idx: 0, last: this.world.pois.find((q) => q.id === 'taxi'), busy: false };
    this.S.job = 'route'; this.setTarget(stops[0].x, stops[0].z); UI.toast('🚐 Şirkət maşınına min və dayanacaqları gəz.', 'ok');
  }
  startCourier() {
    this.cancelMission(true); this.cancelFactionMission(true);
    const poi = this.world.pois.find((p) => p.id === 'courier'); const doors = this.world.aptDoors.filter((d) => dist2(d, poi) > 50);
    const stops = []; while (stops.length < 3) { const d = doors[Math.floor(Math.random() * doors.length)]; if (!stops.includes(d)) stops.push(d); }
    this.mission = { type: 'courier', stops, idx: 0, last: poi }; this.S.job = 'courier';
    this.setTarget(stops[0].x, stops[0].z); UI.toast('📦 3 bağlama götürdün. Ünvanlara çatdır!', 'ok');
  }
  updateMission(dt) {
    const m = this.mission, p = this.player; if (!m) return;
    const pos = p.car ? p.car.pos : p.char.root.position;
    if (m.type === 'route') {
      const stop = m.stops[m.idx], d = dist2(pos, stop);
      UI.setJobBanner(p.car === this.companyCar ? `🚐 Dayanacaq ${m.idx + 1}/5 · ${Math.round(d)} m` : '🚐 Şirkət maşınına min');
      if (p.car === this.companyCar && d < 9 && Math.abs(p.car.speed) < 2.5 && !m.busy) {
        m.busy = true;
        this.serverPayout('route', m.last, stop, '🚐 Dayanacaq tamamlandı').then((ok) => {
          if (this.mission !== m) return;
          if (!ok) { setTimeout(() => { m.busy = false; }, 5000); return; }
          m.last = stop; m.idx++; m.busy = false;
          if (m.idx >= m.stops.length) { this.cancelMission(true); UI.toast('🏁 Marşrut tamamlandı!', 'ok'); }
          else this.setTarget(m.stops[m.idx].x, m.stops[m.idx].z);
        });
      }
    } else if (m.type === 'taxi') {
      m.ped.update(dt);
      const cc = this.companyCar, ref = m.stage === 'pickup' ? m.from : m.to; const d = dist2(cc.pos, ref);
      if (p.car === cc) {
        if (m.stage === 'pickup') UI.setJobBanner(`🚕 Sərnişini götür · ${Math.round(d)} m`); else UI.setJobBanner(`🚕 Sərnişini apar · ${Math.round(d)} m`);
        if (d < 9 && Math.abs(cc.speed) < 2.5) {
          if (m.stage === 'pickup') {
            m.stage = 'drop'; m.ped.root.visible = false; this.setTarget(m.to.x, m.to.z);
            addBubble(cc.obj, ['Salam, tələsirəm, zəhmət olmasa tez.', 'Sağ olun, ünvana aparın.', 'Salam! Mərkəzə getməliyəm.'][Math.floor(Math.random() * 3)], '#ffe082', 2.0, 5);
            UI.toast('Sərnişin mindi. Hədəfə apar!', 'ok');
          } else {
            const ride = { from: m.from, to: m.to };
            addBubble(cc.obj, ['Çox sağ olun!', 'Əla sürücüsünüz!', 'Sağ olun, qalın salamat.'][Math.floor(Math.random() * 3)], '#ffe082', 2.0, 4);
            this.scene.remove(m.ped.root); this.clearTarget(); this.mission = { type: 'taxi', stage: 'wait', t: 3 };
            this.serverPayout('taxi', ride.from, ride.to, '🚕 Gediş tamamlandı').then((ok) => { if (ok) this.S.stats.rides++; });
          }
        }
      } else if (m.stage !== 'wait') UI.setJobBanner('🚕 Şirkət taksisinə min');
      if (m.stage === 'wait') { UI.setJobBanner('🚕 Növbəti sifariş gözlənilir…'); m.t -= dt; if (m.t <= 0) this.nextRide(); }
    } else if (m.type === 'courier') {
      const stop = m.stops[m.idx]; const d = dist2(pos, stop);
      UI.setJobBanner(`📦 Bağlama ${m.idx + 1}/3 · ${stop.name} · ${Math.round(d)} m`);
      if (d < 3.6 && !p.car) {
        const prev = m.last; m.last = stop; m.idx++;
        this.serverPayout('courier', prev, stop, '📦 Bağlama çatdırıldı').then((ok) => { if (ok) this.S.stats.parcels++; });
        if (m.idx >= 3) { this.cancelMission(true); UI.toast('Bütün bağlamalar çatdırıldı. Anbara qayıdıb yenisini götür!', 'ok'); }
        else this.setTarget(m.stops[m.idx].x, m.stops[m.idx].z);
      }
    }
  }

  // ---------- needs ----------
  updateNeeds(dt) {
    const S = this.S, running = !this.player.car && this.player.speed > 3.5;
    if (this.downed) { S.health = 0; return; }
    if (this.adm.god) { Object.assign(S, { health: 100, hunger: 100, thirst: 100, energy: 100 }); return; }
    S.hunger = clamp(S.hunger - dt * 0.05, 0, 100);
    S.thirst = clamp(S.thirst - dt * 0.07, 0, 100);
    S.energy = clamp(S.energy - dt * (running ? 0.16 : 0.035), 0, 100);
    if (S.hunger <= 0 || S.thirst <= 0 || S.energy <= 0) S.health = clamp(S.health - dt * 0.6, 0, 100);
    else if (S.hunger > 50 && S.thirst > 50 && S.energy > 30) S.health = clamp(S.health + dt * 0.12, 0, 100);
    if (S.health <= 0) this.faint();
    const low = S.hunger < 15 ? 'Çox acsan! 🍞' : S.thirst < 15 ? 'Çox susamısan! 💧' : S.energy < 12 ? 'Yorğunsan, evə get yat. ⚡' : null;
    if (low && this.t - (this.lastLowWarn || 0) > 25) { this.lastLowWarn = this.t; UI.toast(low, 'err'); }
  }
  faint() { goDown(this); }

  // ---------- cars ----------
  carFree(c) { return !c.driven; }
  findNearCar() {
    const p = this.player.char.root.position; let best = null, bd = 4.6;
    for (const c of this.cars) { if (c.driven) continue; const d = dist2(c.pos, p); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  enterCar(c) {
    const S = this.S;
    if (!S.license && !c.admin) { UI.toast('Sürücülük vəsiqən yoxdur! Vətəndaş Xidmətindən al.', 'err'); return; }
    if (c.company && !['taxi', 'route'].includes(S.job)) { UI.toast('Bu şirkət taksisidir. Taksi Parkından növbəyə başla.', 'err'); return; }
    const p = this.player; p.car = c; c.driven = true; p.char.root.visible = false; p.speed = 0;
    this.headlights.forEach((l, i) => { c.obj.add(l); l.position.set(i ? 0.6 : -0.6, 0.7, 2.2); l.target.position.set(i ? 0.6 : -0.6, 0, 14); c.obj.add(l.target); });
    this.updateControlsVisibility(); this.cam.pitch = 0.28; this.fuelWarned = false;
  }
  exitCar(force) {
    const p = this.player, c = p.car; if (!c) return;
    if (!force && Math.abs(c.speed) > 4) { UI.toast('Əvvəlcə dayan!', 'err'); return; }
    const f = c.forward, left = new THREE.Vector3(f.z, 0, -f.x);
    let spot = null;
    for (const s of [2.4, -2.4, 3.6, -3.6]) { const x = c.pos.x + left.x * s, z = c.pos.z + left.z * s; if (!this.world.pointBlocked(x, z, 0.4)) { spot = { x, z }; break; } }
    if (!spot) spot = { x: c.pos.x - f.x * 3.6, z: c.pos.z - f.z * 3.6 };
    p.char.root.position.set(spot.x, this.world.groundHeight(spot.x, spot.z), spot.z); p.char.root.visible = true; p.heading = c.h;
    c.driven = false; c.speed = 0; p.car = null; engine(false, 0, 0); horn(false);
    this.headlights.forEach((l) => { l.intensity = 0; });
    this.updateControlsVisibility();
  }
  resolveCarCollisions() {
    const all = [...this.cars, ...this.traffic.map((t) => t.car)];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j]; const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z; const d = Math.hypot(dx, dz);
      if (d < 3.4 && d > 0.001) {
        const push = (3.4 - d) * 0.5, nx = dx / d, nz = dz / d;
        const aStatic = !a.driven && !a.ai && Math.abs(a.speed) < 0.1, bStatic = !b.driven && !b.ai && Math.abs(b.speed) < 0.1;
        const wa = aStatic ? 0.1 : 1, wb = bStatic ? 0.1 : 1, s = wa + wb;
        a.pos.x -= nx * push * 2 * wa / s; a.pos.z -= nz * push * 2 * wa / s; b.pos.x += nx * push * 2 * wb / s; b.pos.z += nz * push * 2 * wb / s;
        if (a.driven || b.driven) { const c = a.driven ? a : b; if (Math.abs(c.speed) > 3) c.speed *= 0.6; }
      }
    }
  }

  // ---------- chat ----------
  openChat() { this.chatOpen = true; UI.show('chatBox', true); setTimeout(() => UI.$('chatInput').focus(), 50); }
  closeChat() { this.chatOpen = false; UI.show('chatBox', false); UI.$('chatInput').blur(); }
  sendChat(text) {
    text = text.trim(); if (!text) return;
    const S = this.S, who = `${S.name} ${S.surname}`; const parent = this.player.car ? this.player.car.obj : this.player.char.root;
    let m;
    if ((m = text.match(/^\/me\s+(.+)/i))) { const t = `* ${who} ${m[1]}`; UI.chatAdd(t, '#d7a8ff'); addBubble(parent, t, '#d7a8ff', 2.1, 6); }
    else if ((m = text.match(/^\/do\s+(.+)/i))) { const t = `** ${m[1]} (${who})`; UI.chatAdd(t, '#8fb4ff'); addBubble(parent, t, '#8fb4ff', 2.1, 6); }
    else if ((m = text.match(/^\/try\s+(.+)/i))) { const ok = Math.random() < 0.5; const t = `* ${who} ${m[1]} [${ok ? 'Uğurlu' : 'Uğursuz'}]`; UI.chatAdd(t, ok ? '#7dff9a' : '#ff8a8a'); addBubble(parent, t, ok ? '#7dff9a' : '#ff8a8a', 2.1, 6); }
    else if ((m = text.match(/^\/b\s+(.+)/i))) { UI.chatAdd(`(( ${who}: ${m[1]} ))`, '#aaaaaa'); }
    else {
      UI.chatAdd(`${who}: ${text}`, '#ffffff'); addBubble(parent, text, '#ffffff', 2.1, 5);
      const pp = this.player.char.root.position;
      const near = this.peds.filter((q) => q.root.visible && dist2(q.root.position, pp) < 12);
      if (near.length) { const q = near[Math.floor(Math.random() * near.length)]; q.face(pp); setTimeout(() => addBubble(q.root, PED_LINES[Math.floor(Math.random() * PED_LINES.length)], '#ffffff', 2.1, 4), 1200); }
    }
  }

  // ---------- main update ----------
  frame(dt) {
    this.t += dt;
    const S = this.S, p = this.player;
    const focus = (this.mode === 'play' && p.char) ? (p.car ? p.car.pos : p.char.root.position) : this.cam.look;

    // world sim
    const obstacles = [];
    if (this.mode === 'play' && p.char) obstacles.push(p.car ? p.car.pos : p.char.root.position);
    for (const c of this.cars) obstacles.push(c.pos);
    for (const t of this.traffic) obstacles.push(t.car.pos);
    for (const ped of this.peds) if (ped.root.visible) obstacles.push(ped.root.position);
    for (const t of this.traffic) t.update(dt, obstacles);
    for (const ped of this.peds) ped.update(dt, focus);
    for (const c of this.cars) if (!c.driven && Math.abs(c.speed) > 0.05) c.update(dt, 0, 0, this.world, true);
    this.resolveCarCollisions();
    this.world.update(dt, this.t, focus);
    updateBubbles(dt);

    if (this.mode === 'menu') this.menuCamera(dt);
    else if (this.mode === 'creator') { this.creatorCamera(dt); p.char.update(dt); }
    else this.playUpdate(dt);

    if (this.mode === 'play') this.hour = (this.hour + dt / 60) % 24; // 1 real second = 1 game minute
    this.weatherTimer += dt;
    if (this.weatherTimer >= 240 && !this.weatherLocked) {
      this.weatherTimer = 0;
      this.weatherIndex = (this.weatherIndex + 1) % 3;
      const weather = ['clear', 'cloudy', 'rain'][this.weatherIndex];
      this.env.setWeather(weather);
      if (this.mode === 'play') UI.toast(weather === 'rain' ? 'Yağış başladı.' : weather === 'cloudy' ? 'Hava buludlandı.' : 'Hava açıldı.', 'ok');
    }
    this.env.update(this.hour, focus, this.camera.position);
    this.env.updateWeather(dt, this.camera.position);
    // headlights
    const lit = p.car ? this.env.night : 0;
    this.headlights.forEach((l) => { l.intensity = lit > 0.35 ? 220 * lit : 0; });
    this.gfx.render(this.hour, Math.abs(p.car?.speed || 0));
  }

  menuCamera(dt) {
    const a = this.t * 0.07 + 0.5;
    this.cam.look.set(0, 10, -78);
    this.camera.position.set(Math.sin(a) * 95, 24, -78 + Math.cos(a) * 95);
    this.camera.lookAt(0, 14, -78);
    input.look.dx = input.look.dy = 0;
  }
  creatorCamera(dt) {
    const a = this.t * 0.35 + 0.3, c = this.previewPos;
    this.cam.look.copy(c);
    this.camera.position.set(c.x + Math.sin(a) * 3.4, 1.5, c.z + Math.cos(a) * 3.4);
    const right = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
    this.camera.lookAt(c.x - right.x * 0.95, 1.0, c.z - right.z * 0.95);
  }

  playUpdate(dt) {
    const S = this.S, p = this.player, w = this.world;
    const blocked = UI.modalOpen() || this.chatOpen || !!this.adminFrozen;
    // taps
    for (const k of ['interact', 'enter', 'emote', 'chat', 'phone', 'horn', 'back']) {
      if (!consume(k)) continue;
      if (blocked) { if (k === 'back') { if (this.chatOpen) this.closeChat(); else UI.closeModal(); } continue; }
      if (k === 'interact') this.doInteract();
      else if (k === 'enter' && !this.adm.cuffed) { if (p.car) this.exitCar(); else { const c = this.findNearCar(); if (c) this.enterCar(c); else UI.toast('Yaxında maşın yoxdur.'); } }
      else if (k === 'emote' && !p.car) { p.char.wave(); window.__multiplayer?.sendEmote(); }
      else if (k === 'chat') this.openChat();
      else if (k === 'phone') openPhone(this);
      else if (k === 'horn' && p.car) { this._hornUntil = this.t + 0.28; }
      else if (k === 'back') openPhone(this);
    }
    const inp = blocked || this.downed ? { mx: 0, my: 0, gas: false, brake: false, run: false, handbrake: false, horn: false } :
      { mx: input.moveX, my: input.moveY, gas: !!input.held.gas, brake: !!input.held.brake, run: !!(input.held.run || input.runToggle), handbrake: !!input.held.handbrake, horn: !!input.held.horn };
    // camera look
    const sens = 0.0055 * this.settings.sens;
    this.cam.yaw -= input.look.dx * sens; this.cam.pitch = clamp(this.cam.pitch - input.look.dy * sens * 0.8, 0.05, 1.25);
    input.look.dx = input.look.dy = 0;

    if (this.adminFrozen) {
      p.speed = 0;
      if (p.car) { p.car.speed = 0; p.char.root.position.copy(p.car.pos); engine(true, 0, 0); }
      else { p.char.locomote(0); p.char.update(dt); engine(false, 0, 0); }
    } else if (!p.car) this.updateFoot(dt, inp); else this.updateDriving(dt, inp);
    this.updateNeeds(dt);
    this.updateMission(dt); this.updateFactionMission(dt);
    this.updateProximity();
    this.updateCamera(dt);

    // HUD
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.2;
      const pos = p.car ? p.car.pos : p.char.root.position;
      UI.updateHUD(S, this.hour, w.streetAt(pos.x, pos.z));
      if (!this.mission && !this.factionMission?.active) UI.setJobBanner('');
      UI.setSpeedo(!!p.car, p.car ? Math.abs(p.car.speed) * 3.6 : 0, p.car ? p.car.fuel / p.car.spec.tank * 100 : 0);
    }
    { const pos = p.car ? p.car.pos : p.char.root.position; UI.drawMinimap(w, pos.x, pos.z, this.cam.yaw, p.car ? p.car.h : p.heading, this.target, w.pois); }
    this.saveTimer += dt; if (this.saveTimer > 15) { this.saveTimer = 0; this.save(); }
  }

  updateFoot(dt, inp) {
    const p = this.player, c = p.char, w = this.world, cam = this.cam;
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
    const dx = fx * inp.my + rx * inp.mx, dz = fz * inp.my + rz * inp.mx;
    const mag = Math.min(1, Math.hypot(inp.mx, inp.my));
    const exhausted = this.S.energy <= 0;
    const target = (this.adm.cuffed ? 0 : mag) * (inp.run && !exhausted ? 5.0 : 2.2) * (exhausted ? 0.6 : 1) * (this.adm.speed || 1);
    p.speed += (target - p.speed) * Math.min(1, dt * 10);
    const pos = c.root.position;
    if (mag > 0.05 && !this.adm.cuffed) {
      const want = Math.atan2(dx, dz); p.heading += wrap(want - p.heading) * Math.min(1, dt * 12);
      pos.x += Math.sin(p.heading) * p.speed * dt; pos.z += Math.cos(p.heading) * p.speed * dt;
      if (!this.adm.noclip) { const r = w.resolveCircle(pos.x, pos.z, 0.38); pos.x = r.x; pos.z = r.z; }
    } else p.speed = 0;
    const gh = w.groundHeight(pos.x, pos.z); pos.y += (gh - pos.y) * Math.min(1, dt * 14);
    c.root.rotation.y = p.heading;
    c.locomote(p.speed); c.update(dt);
    engine(false, 0, 0);
  }

  updateDriving(dt, inp) {
    const p = this.player, car = p.car, w = this.world;
    const thr = clamp((inp.gas ? 1 : 0) - (inp.brake ? 1 : 0) + inp.my, -1, 1);
    const hit = car.update(dt, thr, inp.mx, w, inp.handbrake);
    car.hp ??= 100;
    if (hit > 6 && !this.adm.god) { car.hp = Math.max(0, car.hp - hit * 0.6); if (car.hp < 30) UI.toast('🔧 Mühərrik zədələnib. Mexanik çağır.', 'err'); }
    if (car.hp < 30) car.speed = clamp(car.speed, -6, 12);
    p.char.root.position.copy(car.pos); p.heading = car.h; p.speed = Math.abs(car.speed);
    engine(true, Math.abs(car.speed), thr);
    if (hit > 6 && !this.adm.god) { sfx.err(); this.S.health = clamp(this.S.health - hit * 0.25, 0, 100); }
    if (car.fuel < car.spec.tank * 0.1 && !this.fuelWarned) { this.fuelWarned = true; UI.toast('⛽ Yanacaq azdır!', 'err'); }
    if (car.fuel <= 0 && Math.abs(car.speed) < 1 && !this.noFuelWarned) { this.noFuelWarned = true; UI.toast('Yanacaq bitdi! Yanacaq doldurma məntəqəsinə it.', 'err'); }
    if (car.fuel > 1) this.noFuelWarned = false;
    horn(inp.horn || this.t < (this._hornUntil || 0));
  }

  updateProximity() {
    const p = this.player, w = this.world, pos = p.car ? p.car.pos : p.char.root.position;
    let best = null, bd = 1e9;
    for (const poi of w.pois) {
      const d = dist2(pos, poi); const lim = poi.r + (p.car ? 1.5 : 0);
      if (d < lim && d < bd) { if (p.car && poi.id !== 'gas') continue; bd = d; best = poi; }
    }
    this.nearPOI = best;
    this.nearCar = p.car ? null : this.findNearCar();
    this.nearPed = null;
    if (!p.car) { let pd = 2.6; for (const ped of this.peds) { if (!ped.root.visible) continue; const d = dist2(ped.root.position, pos); if (d < pd) { pd = d; this.nearPed = ped; } } }
    this.nearPlayer = null;
    if (!p.car) { let md = 2.6; for (const r of window.__multiplayer?.remote.values() || []) { if (r.vehicle) continue; const d = dist2(r.character.root.position, pos); if (d < md) { md = d; this.nearPlayer = r; } } }
    const btn = UI.$('btnInteract'), lbl = UI.$('interactLbl'), ic = UI.$('interactIcon');
    if (best) { lbl.textContent = best.label; ic.textContent = best.icon; btn.classList.remove('idle'); }
    else if (this.nearPlayer) { lbl.textContent = this.nearPlayer.name; ic.textContent = '👤'; btn.classList.remove('idle'); }
    else if (this.nearPed) { lbl.textContent = 'Danış'; ic.textContent = '💬'; btn.classList.remove('idle'); }
    else { lbl.textContent = 'Əlaqə'; ic.textContent = '✋'; btn.classList.add('idle'); }
    UI.$('btnInteractCar').style.display = (p.car && best && best.id === 'gas') ? '' : 'none';
    UI.$('btnEnter').style.opacity = this.nearCar ? 1 : 0.45;
  }

  doInteract() {
    const p = this.player;
    if (this.nearPOI) { handlePOI(this, this.nearPOI); return; }
    if (this.nearPlayer && !p.car) return playerMenu(this, this.nearPlayer);
    if (this.nearPed && !p.car) { const ped = this.nearPed; ped.face(p.char.root.position); addBubble(ped.root, PED_LINES[Math.floor(Math.random() * PED_LINES.length)], '#ffffff', 2.1, 4); p.char.wave(); }
  }

  updateCamera(dt) {
    const p = this.player, cam = this.cam, car = p.car;
    const watched = this.adm.spec && window.__multiplayer?.remote.get(this.adm.spec);
    const pos = watched ? watched.character.root.position : car ? car.pos : p.char.root.position;
    if (car && performance.now() - input.lastLook > 1800 && Math.abs(car.speed) > 2) cam.yaw += wrap(car.h + Math.PI - cam.yaw) * Math.min(1, dt * 2.2) * (car.speed > 0 ? 1 : 0);
    const dist = car ? 9.2 : (p.speed > 3.5 ? 5.6 : 4.9), height = car ? 1.8 : 1.72;
    const cp = Math.cos(cam.pitch);
    const ox = Math.sin(cam.yaw) * cp, oy = Math.sin(cam.pitch), oz = Math.cos(cam.yaw) * cp;
    const tx = pos.x, ty = pos.y + height, tz = pos.z;
    // shrink if inside a building
    let d = dist;
    for (; d > 1.2; d -= 0.5) { const x = tx + ox * d, z = tz + oz * d, y = ty + oy * d; if (y > 35 || !this.world.pointBlocked(x, z, 0.35)) break; }
    const desired = new THREE.Vector3(tx + ox * d, Math.max(0.5, ty + oy * d), tz + oz * d);
    this.camera.position.lerp(desired, 1 - Math.exp(-dt * 16));
    cam.look.set(tx, ty, tz);
    this.camera.lookAt(cam.look);
  }
}
