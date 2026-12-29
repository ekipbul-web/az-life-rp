import { mountFeatureMenu } from './feature-menu.js';
import * as THREE from 'three';
import { Character, randomLook, normalizeLook } from './character.js';
import { Car, CAR_SPECS } from './vehicles.js';
import { makeLabel, loadPoliceModels, models } from './assets.js';
import { WS_URL, getToken, getServer } from './api.js';
import * as UI from './ui.js';
import { addBubble } from './npcs.js';
import { handleAdmin } from './admin-client.js';

const ROOM = 'baku-1';
// Maşın modelinin həndəsəsi/materialı bütün nüsxələr arasında paylaşılır, ona görə yalnız səhnədən çıxarılır.
const disposeTree = () => {};

/** Autentifikasiyalı realtime müştəri: JWT ilə qoşulur, serverin yayımladığı üniforma/yanacaq məlumatını tətbiq edir. */
export class Multiplayer {
  constructor(game) {
    this.game = game; this.socket = null; this.id = null; this.remote = new Map();
    this.sendTimer = 0; this.retryTimer = 0; this.retries = 0; this.connected = false; this.wantConnect = false;
    this.voiceEnabled = false; this.voiceStream = null; this.voicePeers = new Map(); this.voiceCheck = 0;
  }

  start() { mountFeatureMenu((t) => this.sendChat(t)); this.wantConnect = true; if (!this.socket || this.socket.readyState === WebSocket.CLOSED) this.connect(); }
  /** Çıxış / server dəyişikliyi: köhnə bağlantı saxlanılmır. */
  stop() {
    this.wantConnect = false; this.retries = 0;
    if (this.socket) { this.socket.onclose = null; try { this.socket.close(); } catch {} }
    this.socket = null; this.connected = false; this.id = null; this.clearRemote(); this.closeVoicePeers();
  }

  connect() {
    const token = getToken();
    if (!token) return;
    try {
      const url = `${WS_URL}${WS_URL.includes('?') ? '&' : '?'}server=${encodeURIComponent(getServer())}&token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(url);
      this.socket = ws;
      ws.addEventListener('open', () => {
        const s = this.game.S; if (!s) return;
        this.retries = 0;
        ws.send(JSON.stringify({ type: 'join', room: ROOM, name: `${s.name} ${s.surname}`, look: s.look }));
      });
      ws.addEventListener('message', (event) => { let msg; try { msg = JSON.parse(event.data); } catch { return; } this.receive(msg); });
      ws.addEventListener('close', (event) => {
        if (this.socket !== ws) return;
        this.connected = false; this.id = null; this.clearRemote(); this.closeVoicePeers();
        if (event.code === 4000) { UI.toast('Hesaba başqa yerdən daxil olundu.', 'err'); this.wantConnect = false; return; }
        if (event.code === 4001) { UI.toast('Administrator tərəfindən serverdən çıxarıldın.', 'err'); this.wantConnect = false; return; }
        if (event.code === 4003) { UI.toast('Hesabın bloklanıb və ya sessiya etibarsızdır (4003).', 'err'); this.wantConnect = false; return; }
        const reason = String(event.reason || '').slice(0, 90);
        UI.toast(`Multiplayer bağlantısı kəsildi (kod ${event.code || 1006})${reason ? ': ' + reason : '.'}`, 'err');
        this.retryTimer = Math.min(30, 3 * 2 ** Math.min(this.retries++, 4)); // eksponensial geri çəkilmə
      });
      ws.addEventListener('error', () => {
        this.connected = false;
        UI.toast('Multiplayer WebSocket bağlantısı qurula bilmədi. Yenidən yoxlanılır…', 'err');
      });
    } catch (e) { console.warn('Multiplayer connection failed', e); this.retryTimer = 8; }
  }

  send(obj) { if (this.connected && this.socket?.readyState === WebSocket.OPEN) { this.socket.send(JSON.stringify(obj)); return true; } return false; }
  sendLook() { this.send({ type: 'look', look: this.game.S.look }); }
  sendEmote() { this.send({ type: 'emote', emote: 'wave' }); }

  receive(msg) {
    const g = this.game;
    switch (msg.type) {
      case 'welcome':
        this.id = msg.id; this.connected = true;
        for (const p of msg.players || []) this.addRemote(p);
        this.applyIdentity(msg.identity);
        g.adm = {}; UI.show('btnAdmTool', !!msg.admin); this.applyWorld(msg.world);
        if (Number.isFinite(msg.fuel)) this.applyFuel(msg.fuel);
        UI.toast('🌐 Multiplayer serverə qoşuldun.', 'ok');
        break;
      case 'join': if (msg.player?.id !== this.id) this.addRemote(msg.player); break;
      case 'leave': this.removeRemote(msg.id); break;
      case 'state': {
        const r = this.remote.get(msg.player?.id);
        if (r) { r.target.set(Number(msg.player.x) || 0, r.target.y, Number(msg.player.z) || 0); r.heading = Number(msg.player.h) || 0; this.setRemoteVehicle(r, msg.player.car); }
        break;
      }
      case 'look': {
        if (msg.id === this.id) { this.applyIdentityLook(msg.look); break; }
        const r = this.remote.get(msg.id); if (r) r.character.setLook(msg.look);
        break;
      }
      case 'emote': { const r = this.remote.get(msg.id); if (r && !r.vehicle) { if (msg.emote === 'wave') r.character.wave(); else r.character.setPose(msg.emote); } break; }
      case 'admin':
        if(msg.action==='freeze'){g.adminFrozen=true;UI.toast(msg.message||'Hərəkətin donduruldu.','err')}
        else if(msg.action==='unfreeze'){g.adminFrozen=false;UI.toast(msg.message||'Hərəkət açıldı.','ok')}
        else if(msg.action==='kick'){this.wantConnect=false;UI.toast(msg.message||'Serverdən çıxarıldın.','err')}
        else UI.toast(msg.message||'Admin əməliyyatı tətbiq edildi.','err');
        handleAdmin(g,msg).catch(()=>{});break;
      case 'ban': window.dispatchEvent(new CustomEvent('rp:ban',{detail:msg.ban||{}}));break;
      case 'world': this.applyWorld(msg); break;
      case 'identity': this.applyIdentity(msg); break;
      case 'fuel_update': this.applyFuel(msg.fuel); break;
      case 'fuel_empty': { const c = g.cars.find((x) => x.owned); if (c) c.fuel = 0; break; }
      case 'reset': if (g.player.char) { g.player.char.root.position.x = msg.x; g.player.char.root.position.z = msg.z; } if (g.player.car) { g.player.car.pos.x = msg.x; g.player.car.pos.z = msg.z; g.player.car.speed = 0; } break;
      case 'voice_signal': this.handleVoiceSignal(msg.from, msg.signal); break;
      case 'chat': UI.chatAdd(`🌐 ${msg.name}: ${msg.text}`, '#8be9fd'); this.bubble(msg.id, msg.text, '#ffffff'); break;
      case 'rp': {
        const { kind, name, text, ok } = msg;
        const line = kind === 's' ? `${name} qışqırır: ${text}!` : kind === 'low' ? `${name} pıçıldayır: ${text}` : kind === 'ooc' ? `(( OOC ${name}: ${text} ))` : kind === 'roll' ? `🎲 ${name}: ${text}/100` : kind === 'me' ? `* ${name} ${text}` : kind === 'do' ? `** ${text} (${name})` : kind === 'try' ? `* ${name} ${text} [${ok ? 'Uğurlu' : 'Uğursuz'}]` : `(( ${name}: ${text} ))`;
        const color = { me: '#d7a8ff', do: '#8fb4ff', try: ok ? '#7dff9a' : '#ff8a8a', b: '#aaaaaa', s: '#ffd166', low: '#b0bec5', ooc: '#90a4ae', roll: '#ffe082' }[kind];
        UI.chatAdd(line, color); if (kind !== 'b' && kind !== 'ooc') this.bubble(msg.id, line, color);
        break;
      }
      case 'private_message': UI.chatAdd(`✉ ${msg.from} → ${msg.to}: ${msg.text}`, '#ffb3f0'); break;
      case 'system': UI.chatAdd(String(msg.text), '#ffd54f'); break;
      case 'error': UI.toast(msg.message || 'Multiplayer xətası.', 'err'); break;
      default:
    }
  }

  applyWorld(w) {
    if (!w) return; const g = this.game;
    if (w.weather) { g.weatherLocked = true; g.env.setWeather(w.weather); }
    if (Number.isFinite(w.hour)) g.hour = w.hour;
  }

  /** Server fraksiya/növbə vəziyyətini bildirir; uniforma yalnız oradan gəlir. */
  applyIdentity(identity) {
    if (!identity || !this.game.S) return;
    this.game.isPolice = identity.faction === 'police' && !!identity.onDuty;
    UI.show('btnPolice', identity.faction === 'police' && !!identity.onDuty);
    const uniform = identity.uniform || null;
    if ((this.game.S.look.uniform || null) !== uniform) this.game.applyDuty(uniform);
  }
  applyIdentityLook(look) { if (look && (this.game.S.look.uniform || null) !== (look.uniform || null)) this.game.applyDuty(look.uniform || null); }
  applyFuel(pct) {
    const c = this.game.cars.find((x) => x.owned);
    if (c && Number.isFinite(pct) && pct < 99) c.fuel = Math.min(c.fuel, c.spec.tank * pct / 100);
  }

  /** Oyunçunun (özünün və ya başqasının) başı üstündə nitq balonu. */
  bubble(id, text, color) {
    const r = this.remote.get(id), me = this.game.player;
    const parent = id === this.id ? (me.car ? me.car.obj : me.char?.root) : r && (r.vehicle ? r.vehicle.obj : r.character.root);
    if (parent) addBubble(parent, text, color, 2.1, 6);
  }

  addRemote(p) {
    if (!p?.id || this.remote.has(p.id)) return;
    const c = new Character(normalizeLook(p.look) || randomLook());
    const x = Number(p.x) || 0, z = Number(p.z) || 0;
    c.root.position.set(x, this.game.world.groundHeight(x, z), z);
    c.root.rotation.y = Number(p.h) || 0;
    this.game.scene.add(c.root);
    const name = String(p.name || '').slice(0, 28);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeLabel(name), transparent: true, depthWrite: false }));
    tag.scale.set(2.6, 0.49, 1); tag.position.set(0, 2.25, 0); tag.renderOrder = 15; c.root.add(tag);
    const remote = { name, user: p.user, character: c, tag, target: c.root.position.clone(), heading: Number(p.h) || 0, vehicle: null, vehicleTarget: new THREE.Vector3(x, 0, z), vehicleHeading: Number(p.h) || 0, vehicleSpeed: 0, name };
    this.remote.set(p.id, remote);
    if (p.emote) c.setPose(p.emote);
    this.setRemoteVehicle(remote, p.car);
  }

  setRemoteVehicle(remote, vehicle) {
    if (vehicle && typeof vehicle === 'object' && ['police_lambo', 'police_shelby', 'police_gtr'].includes(vehicle.id)) {
      const spec = CAR_SPECS[vehicle.id];
      if (spec && !models[spec.key]) { loadPoliceModels().then(() => this.setRemoteVehicle(remote, vehicle)).catch(() => {}); return; }
    }
    if (!vehicle || typeof vehicle !== 'object' || !['modern', 'wedge', 'police_lambo', 'police_shelby', 'police_gtr'].includes(vehicle.id)) {
      if (remote.vehicle) { this.game.scene.remove(remote.vehicle.obj); disposeTree(remote.vehicle.obj); remote.vehicle = null; }
      remote.character.root.visible = true; return;
    }
    if (!remote.vehicle || remote.vehicle.id !== vehicle.id) {
      if (remote.vehicle) { this.game.scene.remove(remote.vehicle.obj); disposeTree(remote.vehicle.obj); }
      remote.vehicle = new Car(vehicle.id, this.game.scene); remote.vehicle.owned = false; remote.vehicle.ai = false;
      remote.vehicle.pos.set(Number(vehicle.x) || 0, 0, Number(vehicle.z) || 0);
    }
    remote.character.root.visible = false;
    remote.vehicleTarget.set(Number(vehicle.x) || 0, 0, Number(vehicle.z) || 0); remote.vehicleHeading = Number(vehicle.h) || 0;
    remote.vehicleSpeed = Math.max(-12, Math.min(45, Number(vehicle.speed) || 0));
  }

  removeRemote(id) {
    const r = this.remote.get(id); if (!r) return;
    this.game.scene.remove(r.character.root);
    if (r.vehicle) { this.game.scene.remove(r.vehicle.obj); disposeTree(r.vehicle.obj); }
    r.tag.material.map?.dispose(); r.tag.material.dispose();
    r.character.dispose();
    this.closeVoicePeer(id); this.remote.delete(id);
  }
  clearRemote() { for (const id of [...this.remote.keys()]) this.removeRemote(id); }

  update(dt) {
    if (!this.game.S || this.game.mode !== 'play') return;
    if (this.wantConnect && (!this.socket || this.socket.readyState === WebSocket.CLOSED)) {
      this.retryTimer -= dt; if (this.retryTimer <= 0) this.connect();
    }
    const p = this.game.player, pos = p.car ? p.car.pos : p.char.root.position;
    this.sendTimer += dt;
    if (this.connected && this.sendTimer >= 0.1) {
      this.sendTimer = 0;
      this.send({ type: 'state', x: pos.x, z: pos.z, h: p.car ? p.car.h : p.heading, vehicle: p.car ? { id: p.car.id, speed: Number(p.car.speed) || 0, owned: !!p.car.owned } : null });
    }
    this.voiceCheck += dt; if (this.voiceEnabled && this.voiceCheck >= 0.5) { this.voiceCheck = 0; this.syncVoicePeers(); }
    const k = Math.PI * 2;
    for (const r of this.remote.values()) {
      const d = r.target.distanceTo(r.character.root.position);
      if (!r.vehicle) {
        r.character.root.position.lerp(r.target, Math.min(1, dt * 12));
        const diff = ((r.heading - r.character.root.rotation.y + Math.PI * 3) % k) - Math.PI;
        r.character.root.rotation.y += diff * Math.min(1, dt * 10);
        r.character.locomote(d > 0.035 ? Math.min(5, d / Math.max(dt, 0.001)) : 0); r.character.update(dt);
      } else {
        const v = r.vehicle;
        v.pos.lerp(r.vehicleTarget, Math.min(1, dt * 12));
        v.h += (((r.vehicleHeading - v.h + Math.PI * 3) % k) - Math.PI) * Math.min(1, dt * 10);
        v.speed += (r.vehicleSpeed - v.speed) * Math.min(1, dt * 8);
        v.obj.rotation.y = v.h; v.pos.y = this.game.world.groundHeight(v.pos.x, v.pos.z);
        const lean = Math.max(-0.07, Math.min(0.07, -v.speed * 0.0018)); v.roll += (lean - v.roll) * Math.min(1, dt * 6); v.inner.rotation.z = v.roll;
        r.character.root.position.copy(v.pos); // ad lövhəsi maşının üstündə qalsın
      }
      r.tag.visible = r.vehicle ? false : r.character.root.position.distanceTo(pos) < 40;
    }
  }

  // ---------- yaxınlıq səsi ----------
  async toggleVoice() {
    if (this.voiceEnabled) {
      this.voiceEnabled = false; this.closeVoicePeers(); this.voiceStream?.getTracks().forEach((t) => t.stop()); this.voiceStream = null;
      const b = UI.$('btnVoice'); if (b) b.textContent = '🎙️'; UI.toast('Səsli danışıq söndürüldü.'); return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Bu cihazda mikrofon icazəsi dəstəklənmir.');
      this.voiceStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      this.voiceEnabled = true; const b = UI.$('btnVoice'); if (b) b.textContent = '🔴';
      UI.toast('Mikrofon aktivdir. Yaxınlıqdakı oyunçular səni eşidə bilər.', 'ok'); this.syncVoicePeers();
    } catch (error) { this.voiceEnabled = false; UI.toast(error.name === 'NotAllowedError' ? 'Mikrofon icazəsi verilmədi. Telefon ayarlarından icazə ver.' : (error.message || 'Mikrofon açıla bilmədi.'), 'err'); }
  }
  sendVoiceSignal(to, signal) { this.send({ type: 'voice_signal', to, signal }); }
  createVoicePeer(id, initiator) {
    if (!this.voiceEnabled || this.voicePeers.has(id)) return this.voicePeers.get(id);
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] });
    const state = { pc, initiator, audio: null, pendingCandidates: [] }; this.voicePeers.set(id, state);
    this.voiceStream?.getTracks().forEach((track) => pc.addTrack(track, this.voiceStream));
    pc.onicecandidate = (e) => { if (e.candidate) this.sendVoiceSignal(id, { type: 'ice', candidate: e.candidate }); };
    pc.ontrack = (e) => {
      const stream = e.streams?.[0]; if (!stream) return;
      let audio = state.audio; if (!audio) { audio = new Audio(); audio.autoplay = true; audio.playsInline = true; document.body.appendChild(audio); state.audio = audio; }
      audio.srcObject = stream; audio.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) this.closeVoicePeer(id); };
    if (initiator) pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => this.sendVoiceSignal(id, { type: 'offer', sdp: pc.localDescription })).catch((e) => console.warn('Voice offer failed', e));
    return state;
  }
  async handleVoiceSignal(from, signal) {
    if (!this.voiceEnabled || !from || !signal) return;
    const remote = this.remote.get(from); if (!remote) return;
    const mine = this.game.player.car ? this.game.player.car.pos : this.game.player.char.root.position;
    const other = remote.vehicle ? remote.vehicle.pos : remote.character.root.position;
    if (Math.hypot(mine.x - other.x, mine.z - other.z) > 38) { this.closeVoicePeer(from); return; }
    let state = this.voicePeers.get(from); if (signal.type === 'offer' && !state) state = this.createVoicePeer(from, false); if (!state) return;
    try {
      if (signal.type === 'offer') { await state.pc.setRemoteDescription(signal.sdp); for (const c of state.pendingCandidates) await state.pc.addIceCandidate(c); state.pendingCandidates = []; const answer = await state.pc.createAnswer(); await state.pc.setLocalDescription(answer); this.sendVoiceSignal(from, { type: 'answer', sdp: state.pc.localDescription }); }
      else if (signal.type === 'answer' && state.initiator) { await state.pc.setRemoteDescription(signal.sdp); for (const c of state.pendingCandidates) await state.pc.addIceCandidate(c); state.pendingCandidates = []; }
      else if (signal.type === 'ice' && signal.candidate) { if (state.pc.remoteDescription) await state.pc.addIceCandidate(signal.candidate); else state.pendingCandidates.push(signal.candidate); }
    } catch (error) { console.warn('Voice signaling failed', error); this.closeVoicePeer(from); }
  }
  syncVoicePeers() {
    if (!this.voiceEnabled || !this.connected) return;
    const p = this.game.player, mine = p.car ? p.car.pos : p.char.root.position;
    for (const [id, r] of this.remote) {
      const other = r.vehicle ? r.vehicle.pos : r.character.root.position, near = Math.hypot(mine.x - other.x, mine.z - other.z) <= 35;
      if (!near) { this.closeVoicePeer(id); continue; }
      if (!this.voicePeers.has(id) && String(this.id) < String(id)) this.createVoicePeer(id, true);
    }
  }
  closeVoicePeer(id) { const s = this.voicePeers.get(id); if (!s) return; try { s.pc.ontrack = null; s.pc.close(); } catch {} if (s.audio) { s.audio.pause(); s.audio.srcObject = null; s.audio.remove(); } this.voicePeers.delete(id); }
  closeVoicePeers() { for (const id of [...this.voicePeers.keys()]) this.closeVoicePeer(id); }

  setPose(name) { this.game.player.char.setPose(name); this.send({ type: 'emote', emote: name }); }
  sendAdminAction(payload) { return this.send({ type:'admin_action', ...payload }); }
  sendChat(text) { const anim = String(text).match(/^\/anim\s+(\w+)/i); if (anim) return this.game.downed || this.game.player.car ? undefined : this.setPose(anim[1].toLowerCase()); if (!this.send({ type: 'chat', text })) UI.toast('Multiplayer serverə qoşulu deyilsən.', 'err'); }
}
