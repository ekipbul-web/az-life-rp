import * as THREE from 'three';
import { Character, randomLook } from './character.js';
import * as UI from './ui.js';

const WS_URL = import.meta.env.VITE_RP_WS_URL || 'wss://az-life-rp-api.onrender.com/guest';
const ROOM = 'baku-1';

export class Multiplayer {
  constructor(game) {
    this.game = game;
    this.socket = null;
    this.id = null;
    this.remote = new Map();
    this.sendTimer = 0;
    this.retryTimer = 0;
    this.connected = false;
  }

  start() {
    if (!this.socket || this.socket.readyState === WebSocket.CLOSED) this.connect();
  }

  connect() {
    if (!WS_URL) {
      UI.toast('Multiplayer server ünvanı hələ qoşulmayıb.', 'err');
      return;
    }
    try {
      const ws = new WebSocket(WS_URL);
      this.socket = ws;
      ws.addEventListener('open', () => {
        const s = this.game.S;
        if (!s) return;
        ws.send(JSON.stringify({ type: 'join', room: ROOM, name: `${s.name} ${s.surname}`, look: s.look }));
      });
      ws.addEventListener('message', (event) => {
        let msg; try { msg = JSON.parse(event.data); } catch { return; }
        this.receive(msg);
      });
      ws.addEventListener('close', () => {
        this.connected = false; this.id = null;
        this.clearRemote();
        this.retryTimer = 4;
      });
      ws.addEventListener('error', () => { this.connected = false; });
    } catch (e) {
      console.warn('Multiplayer connection failed', e);
      this.retryTimer = 4;
    }
  }

  receive(msg) {
    if (msg.type === 'welcome') {
      this.id = msg.id; this.connected = true;
      for (const p of msg.players || []) this.addRemote(p);
      UI.toast('🌐 Multiplayer serverə qoşuldun.', 'ok');
    } else if (msg.type === 'join') {
      if (msg.player?.id !== this.id) this.addRemote(msg.player);
    } else if (msg.type === 'leave') {
      this.removeRemote(msg.id);
    } else if (msg.type === 'state') {
      const r = this.remote.get(msg.player?.id);
      if (r) {
        r.target.set(msg.player.x, r.target.y, msg.player.z);
        r.heading = Number(msg.player.h) || 0;
        r.car = !!msg.player.car;
      }
    } else if (msg.type === 'chat') {
      UI.chatAdd(`🌐 ${msg.name}: ${msg.text}`, '#8be9fd');
    } else if (msg.type === 'error') UI.toast(msg.message || 'Multiplayer xətası.', 'err');
  }

  addRemote(p) {
    if (!p?.id || this.remote.has(p.id)) return;
    const c = new Character(p.look || randomLook());
    c.root.position.set(Number(p.x) || 0, this.game.world.groundHeight(Number(p.x) || 0, Number(p.z) || 0), Number(p.z) || 0);
    c.root.rotation.y = Number(p.h) || 0;
    this.game.scene.add(c.root);
    this.remote.set(p.id, { character: c, target: c.root.position.clone(), heading: Number(p.h) || 0, car: !!p.car });
  }

  removeRemote(id) {
    const r = this.remote.get(id);
    if (!r) return;
    this.game.scene.remove(r.character.root);
    r.character.root.traverse((o) => {
      if (o.isMesh) { o.geometry?.dispose(); if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material?.dispose(); }
    });
    this.remote.delete(id);
  }
  clearRemote() { for (const id of [...this.remote.keys()]) this.removeRemote(id); }

  update(dt) {
    if (!this.game.S || this.game.mode !== 'play') return;
    if (!this.socket || this.socket.readyState === WebSocket.CLOSED) {
      this.retryTimer -= dt;
      if (this.retryTimer <= 0 && WS_URL) this.connect();
    }
    const p = this.game.player;
    const pos = p.car ? p.car.pos : p.char.root.position;
    this.sendTimer += dt;
    if (this.connected && this.sendTimer >= 0.1 && this.socket?.readyState === WebSocket.OPEN) {
      this.sendTimer = 0;
      this.socket.send(JSON.stringify({ type: 'state', x: pos.x, z: pos.z, h: p.car ? p.car.h : p.heading, car: !!p.car }));
    }
    for (const r of this.remote.values()) {
      const d = r.target.distanceTo(r.character.root.position);
      r.character.root.position.lerp(r.target, Math.min(1, dt * 12));
      r.character.root.rotation.y += (r.heading - r.character.root.rotation.y) * Math.min(1, dt * 10);
      r.character.locomote(d > 0.035 ? Math.min(5, d / Math.max(dt, 0.001)) : 0);
      r.character.update(dt);
    }
  }

  sendChat(text) {
    if (this.connected && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'chat', text }));
    else UI.toast('Multiplayer serverə qoşulu deyilsən.', 'err');
  }
}
