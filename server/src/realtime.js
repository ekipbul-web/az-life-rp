import { WebSocketServer, WebSocket } from 'ws';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { pool, runInServer, SERVER_IDS, pools } from './db.js';
import {
  isMovementPlausible, isInsideMap, isNearPosition, sanitizeLook, sanitizePersonName, sanitizeChatText, CHAT_FILTER,
  TELEPORT_PENALTY_MS, FUEL_PERCENT_PER_METER, FACTION_BASE, POIS, clamp, num
  , isAdminRole
} from './game-rules.js';
import { runSocialCommand } from './social.js';
import { runLifeCommand } from './life.js';
import { changeVitals } from './vitals.js';
import { runFeature } from './features.js';
import { withTx } from './db.js';
import { CHAT_FILTER as FX_FILTER, POIS as FX_POIS } from './game-rules.js';
import { isCuffed } from './police.js';
import { JAIL, VEHICLE_IDS } from './admin-tools.js';

const MAX_CLIENTS_PER_SERVER = Number(process.env.MAX_PLAYERS || 80);
const MAX_CONNECTIONS_PER_IP = Number(process.env.MAX_CONNECTIONS_PER_IP || 6);
const STATE_MIN_INTERVAL_MS = 70;
const CHAT_MIN_INTERVAL_MS = 900;
const WALK_MAX_SPEED = 9;     // m/s (qaçış ~5 m/s + tolerans)
const DRIVE_MAX_SPEED = 52;   // m/s (maşın maksimumu 42 m/s + tolerans)
const VOICE_RANGE = 40;
const FUEL_FLUSH_MS = 20_000;

/**
 * Autentifikasiyalı realtime kanalı.
 * Köhnə `/guest` yolu geriyə uyğunluq üçün saxlanılıb, lakin indi JWT tələb edir:
 * ad saxtakarlığı, ban/mute yan keçidi və anonim spam bağlanıb.
 */
export function attachRealtime(httpServer, { jwtSecret, allowedOrigins = [], handleCommand }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  const sessions = new Map();      // ws -> player
  const accounts = new Map();      // `${serverId}:${accountId}` -> ws
  const ipCounts = new Map();

  const worlds = new Map();        // serverId -> { weather, hour, at }
  const worldView = (id) => { const w = worlds.get(id); if (!w) return null; return { weather: w.weather, hour: w.hour === undefined ? undefined : (w.hour + (Date.now() - w.at) / 60000) % 24 }; };
  const within = (a, b, r) => Math.hypot(a.x - b.x, a.z - b.z) <= r;
  const keyOf = (serverId, accountId) => `${serverId}:${accountId}`;
  const send = (ws, data) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); };
  const publicView = (p) => ({ id: p.id, name: p.name, x: p.x, z: p.z, h: p.h, car: p.car, user: p.username, look: p.look, emote: p.emote });
  const roomMembers = (p) => [...sessions.entries()].filter(([, q]) => q.room === p.room && q.joined);
  function broadcastRoom(p, data, { includeSelf = false, range = Infinity } = {}) {
    const raw = JSON.stringify(data);
    for (const [ws, q] of roomMembers(p)) if ((includeSelf || q !== p) && (range === Infinity || within(p, q, range)) && ws.readyState === WebSocket.OPEN) ws.send(raw);
  }
  function broadcastServer(serverId, data) {
    const raw = JSON.stringify(data);
    for (const [ws, q] of sessions) if (q.serverId === serverId && ws.readyState === WebSocket.OPEN) ws.send(raw);
  }

  function clientIp(req) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return forwarded || req.socket.remoteAddress || 'unknown';
  }

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/guest' && url.pathname !== '/ws') return socket.destroy();
      const origin = req.headers.origin;
      if (origin && allowedOrigins.length && !allowedOrigins.includes(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        return socket.destroy();
      }
      const serverId = String(url.searchParams.get('server') || 'az1').toLowerCase();
      if (!SERVER_IDS.includes(serverId) || !pools[serverId]) { socket.write('HTTP/1.1 400 Bad Request\r\n\r\n'); return socket.destroy(); }
      let payload;
      try {
        payload = jwt.verify(url.searchParams.get('token') || '', jwtSecret, { issuer: 'az-life-rp', algorithms: ['HS256'] });
        if (payload.serverId !== serverId) throw new Error('Server mismatch');
      } catch {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        return socket.destroy();
      }
      const ip = clientIp(req);
      if ((ipCounts.get(ip) || 0) >= MAX_CONNECTIONS_PER_IP) { socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n'); return socket.destroy(); }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, { payload, serverId, ip }));
    } catch {
      socket.destroy();
    }
  });

  async function loadIdentity(p) {
    const q = await runInServer(p.serverId, () => pool.query(
      `SELECT pl.username,pl.role,pl.muted_until,pl.banned_until,pl.jailed_until,pl.wanted,
              COALESCE(pp.fuel,100) AS fuel,
              fm.faction_key,fm.on_duty,pp.game_state->>'downedAt' AS downed
         FROM players pl
         LEFT JOIN player_profiles pp ON pp.player_id=pl.id
         LEFT JOIN faction_members fm ON fm.player_id=pl.id
        WHERE pl.id=$1`, [p.accountId]));
    const row = q.rows[0];
    if (!row) return null;
    return row;
  }
  function applyIdentity(p, row) {
    p.username = row.username;
    p.downed = Number(row.downed) > 0;
    p.role = row.role;
    p.mutedUntil = row.muted_until ? new Date(row.muted_until).getTime() : 0;
    p.bannedUntil = row.banned_until ? new Date(row.banned_until).getTime() : 0;
    p.wanted = row.wanted || 0;
    p.jailedUntil = row.jailed_until ? new Date(row.jailed_until).getTime() : 0;
    p.faction = row.faction_key || null;
    p.onDuty = Boolean(row.on_duty);
    p.uniform = p.onDuty && FACTION_BASE[p.faction] ? p.faction : null;
  }

  wss.on('connection', (ws, ctx) => {
    const { payload, serverId, ip } = ctx;
    const key = keyOf(serverId, payload.sub);
    const countForServer = [...sessions.values()].filter((q) => q.serverId === serverId).length;
    if (countForServer >= MAX_CLIENTS_PER_SERVER) {
      send(ws, { type: 'error', message: 'Server doludur. Bir az sonra yenidən yoxla.' });
      return ws.close(1013, 'Server full');
    }
    const previous = accounts.get(key);
    if (previous) previous.close(4000, 'Signed in elsewhere');

    ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
    const player = {
      id: randomUUID(), accountId: String(payload.sub), serverId, ip, room: `${serverId}:baku-1`, joined: false,
      username: payload.username, name: payload.username, role: 'player', look: sanitizeLook(null),
      x: 0, z: 0, h: 0, car: null, uniform: null, faction: null, onDuty: false,
      mutedUntil: 0, bannedUntil: 0, frozen: false,
      lastState: 0, lastChat: 0, lastJump: 0, fuel: 100, fuelDirty: false, fuelSentAt: 0
    };
    sessions.set(ws, player);
    accounts.set(key, ws);
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    const ready = loadIdentity(player).then((row) => {
      if (!row) { ws.close(1008, 'Account unavailable'); return false; }
      applyIdentity(player, row);
      player.fuel = clamp(num(row.fuel, 100), 0, 100);
      if (player.bannedUntil > Date.now()) { ws.close(4003, 'Account banned'); return false; }
      return true;
    }).catch((error) => { console.error('realtime identity failed', error.message); ws.close(1011, 'Server error'); return false; });

    ws.on('message', (raw) => {
      ready.then((ok) => { if (ok) return runInServer(serverId, () => onMessage(ws, player, raw)); }).catch((error) => console.error('realtime message failed', error.message));
    });
    ws.on('close', () => ready.then(() => cleanup(ws, player, key)));
    ws.on('error', () => ws.terminate());
  });

  function cleanup(ws, p, key) {
    if (!sessions.has(ws)) return;
    sessions.delete(ws);
    if (accounts.get(key) === ws) accounts.delete(key);
    const left = (ipCounts.get(p.ip) || 1) - 1;
    if (left <= 0) ipCounts.delete(p.ip); else ipCounts.set(p.ip, left);
    if (p.joined) broadcastRoom(p, { type: 'leave', id: p.id });
    flushFuel(p).catch(() => {});
  }

  async function flushFuel(p) {
    if (!p.fuelDirty) return;
    p.fuelDirty = false;
    await runInServer(p.serverId, () => pool.query('UPDATE player_profiles SET fuel=LEAST(fuel,$2::int) WHERE player_id=$1', [p.accountId, Math.round(p.fuel)]));
  }

  async function onMessage(ws, p, raw) {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (p.joined) return;
      p.name = sanitizePersonName(msg.name) || p.username;
      p.look = sanitizeLook(msg.look, { uniform: p.uniform });
      p.joined = true;
      send(ws, {
        type: 'welcome', id: p.id, fuel: Math.round(p.fuel),
        identity: { faction: p.faction, onDuty: p.onDuty, uniform: p.uniform },
        admin: isAdminRole(p.role), world: worldView(p.serverId),
        players: roomMembers(p).filter(([, q]) => q !== p && !q.inv).map(([, q]) => publicView(q))
      });
      broadcastRoom(p, { type: 'join', player: publicView(p) });
      send(ws, { type: 'admin', action: 'wanted', level: p.wanted });
      if (isCuffed(p)) send(ws, { type: 'admin', action: 'cuffed', on: true });
      if (p.jailedUntil > Date.now()) live.teleport(p, JAIL.x, JAIL.z);
      return;
    }
    if (!p.joined) return;

    // Görünməz admin heç bir görünüş/səs hadisəsi yaymır; spam-a qarşı ümumi limit.
    if (['look', 'emote'].includes(msg.type)) { if (p.inv || Date.now() - (p.lastFx || 0) < 300) return; p.lastFx = Date.now(); }
    switch (msg.type) {
      case 'state': return onState(ws, p, msg);
      case 'chat': return onChat(ws, p, msg);
      case 'look': {
        p.look = sanitizeLook(msg.look, { uniform: p.uniform });
        broadcastRoom(p, { type: 'look', id: p.id, look: p.look });
        return;
      }
      case 'emote': {
        if (p.car || !['wave', 'stop', 'sit', 'lie', 'hands', 'dance', 'smoke'].includes(msg.emote)) return;
        p.emote = ['wave', 'stop'].includes(msg.emote) ? null : msg.emote;
        broadcastRoom(p, { type: 'emote', id: p.id, emote: msg.emote });
        return;
      }
      case 'voice_signal': {
        const target = roomMembers(p).find(([, q]) => q.id === String(msg.to || ''));
        if (!target || Math.hypot(target[1].x - p.x, target[1].z - p.z) > VOICE_RANGE) return;
        const signal = msg.signal;
        if (!signal || !['offer', 'answer', 'ice'].includes(signal.type) || JSON.stringify(signal).length > 6000) return;
        send(target[0], { type: 'voice_signal', from: p.id, signal });
        return;
      }
      default:
    }
  }

  function onState(ws, p, msg) {
    const now = Date.now();
    if (now - p.lastState < STATE_MIN_INTERVAL_MS) return;
    const x = Number(msg.x), z = Number(msg.z), h = Number(msg.h);
    if (!isInsideMap(x, z) || !Number.isFinite(h) || Math.abs(h) > 100) return;
    if (p.frozen) { send(ws, { type: 'reset', x: p.x, z: p.z }); return; }

    const driving = msg.vehicle && typeof msg.vehicle === 'object' && VEHICLE_IDS.includes(String(msg.vehicle.id));
    if (p.jailedUntil > now && !within({ x, z }, JAIL, JAIL.r)) { send(ws, { type: 'reset', x: JAIL.x, z: JAIL.z }); p.x = JAIL.x; p.z = JAIL.z; return; }
    const cuffed = isCuffed(p) || p.downed;
    if (cuffed && !within({ x, z }, p, 0.8)) { send(ws, { type: 'reset', x: p.x, z: p.z }); return; }
    if (cuffed && msg.vehicle) msg.vehicle = null;
    const moved = Math.hypot(x - p.x, z - p.z);
    const dt = p.lastState ? Math.max(0.05, (now - p.lastState) / 1000) : 0;
    if (dt) {
      const maxSpeed = driving ? DRIVE_MAX_SPEED : WALK_MAX_SPEED;
      if (p.noclip || p.boost > 1 || isMovementPlausible(p, { x, z }, dt, maxSpeed)) {
        if (driving && msg.vehicle.owned) {
          const meters = Math.hypot(x - p.x, z - p.z);
          const before = p.fuel;
          p.fuel = Math.max(0, p.fuel - meters * FUEL_PERCENT_PER_METER);
          if (p.fuel !== before) p.fuelDirty = true;
        }
      } else {
        // Sıçrayış: mövqe qəbul edilir (məs. huşunu itirmə / maşın çağırma), amma bir müddət gəlir əməliyyatları bağlanır.
        p.lastJump = now;
      }
    }
    if (driving) p.lastDrove = now;
    if (moved > 0.3) p.emote = null;
    p.lastState = now; p.x = x; p.z = z; p.h = h;
    p.car = driving ? { id: String(msg.vehicle.id), x, z, h, speed: clamp(num(msg.vehicle.speed), -12, 45), owned: Boolean(msg.vehicle.owned) } : null;
    // Polis qandallı şəxsi arxasınca aparır (yalnız adi hərəkətdə, teleportda yox).
    if (p.drag && p.onDuty && moved < 8) {
      const t = live.get(p.serverId, p.drag);
      if (t && isCuffed(t) && !within(p, t, 2.5)) live.teleport(t, x - Math.sin(h) * 1.5, z - Math.cos(h) * 1.5);
      else if (!t || !isCuffed(t)) p.drag = null;
    } else p.drag = null;
    if (!p.inv) broadcastRoom(p, { type: 'state', player: { id: p.id, x, z, h, car: p.car } });

    if (p.fuelDirty && now - p.fuelSentAt > 5000) {
      p.fuelSentAt = now;
      send(ws, { type: 'fuel_update', fuel: Math.round(p.fuel) });
      if (p.fuel <= 0) send(ws, { type: 'fuel_empty' });
    }
  }

  async function onChat(ws, p, msg) {
    const now = Date.now();
    if (now - p.lastChat < CHAT_MIN_INTERVAL_MS) return send(ws, { type: 'error', message: 'Çox sürətli yazırsan.' });
    p.lastChat = now;
    const text = sanitizeChatText(msg.text, 160);
    if (!text) return;
    // Məsafəli RP çatı: danışıq 25 m, /s 60 m, /low 6 m, /ooc bütün server.
    const rp = text.match(/^\/(me|do|try|b|s|low|ooc|roll)(?:\s+(.+))?$/i);
    if (rp || !text.startsWith('/')) {
      const kind = rp ? rp[1].toLowerCase() : 'say';
      const body = rp ? (rp[2] || '') : text;
      if (!body && kind !== 'roll') return;
      if (p.mutedUntil > now) return send(ws, { type: 'error', message: 'Çatda müvəqqəti susdurulmusan.' });
      if (CHAT_FILTER.test(body)) return send(ws, { type: 'error', message: 'Mesaj qaydalarına uyğun deyil.' });
      const range = { ooc: Infinity, s: 60, low: 6 }[kind] ?? 25;
      const out = kind === 'say' ? { type: 'chat', id: p.id, name: p.name, text: body }
        : { type: 'rp', id: p.id, name: p.name, kind, text: kind === 'roll' ? String(1 + Math.floor(Math.random() * 100)) : body, ok: Math.random() < 0.5 };
      broadcastRoom(p, out, { includeSelf: kind !== 'say', range });
      pool.query('INSERT INTO chat_messages(player_id,username,message) VALUES($1,$2,$3)', [p.accountId, p.username, text]).catch(() => {});
      return;
    }
    const aid = text.match(/^\/aid\s+(\S+)$/i);
    if (aid) {
      const t = live.findByUsername(p.serverId, aid[1]);
      const error = p.faction !== 'ems' || !p.onDuty ? 'Yalnız növbədə olan EMS.' : p.downed || !t || t === p || !t.downed ? 'Huşsuz oyunçu tapılmadı.' : !within(p, t, 4) ? 'Yaxınlaş (4 m).' : null;
      if (error) return send(ws, { type: 'error', message: error });
      await changeVitals(t.accountId, { health: 40 });
      t.downed = false;
      live.notify(t, { type: 'admin', action: 'revived' });
      return send(ws, { type: 'system', text: `${t.username} ayıldıldı.` });
    }
    try {
      const extra = await runFeature({ player: p, text, live }, { pool, withTx, vitals: changeVitals, pois: FX_POIS, filter: FX_FILTER });
      if (extra !== null) return send(ws, { type: 'system', text: extra });
      const life = await runLifeCommand({ player: p, text, live }) ?? await runSocialCommand({ player: p, text, live });
      if (life !== null) return send(ws, { type: 'system', text: life });
    } catch (error) {
      return send(ws, { type: 'error', message: error.message });
    }
    if (p.downed && /^\/use\b/i.test(text)) return send(ws, { type: 'error', message: 'Huşsuzsan.' });
    const show = text.match(/^\/show\s+(id|license)$/i);
    if (show) {
      const q = await pool.query('SELECT has_license,game_state FROM player_profiles WHERE player_id=$1', [p.accountId]);
      const row = q.rows[0] || {}, s = row.game_state || {};
      const card = show[1].toLowerCase() === 'id'
        ? `🪪 Şəxsiyyət: ${[s.name, s.surname].filter(Boolean).join(' ') || p.name}, ${s.age || '?'} yaş, FİN ${s.fin || '—'}`
        : `🚗 ${p.name}, sürücülük vəsiqəsi: ${row.has_license ? 'var' : 'yoxdur'}`;
      return broadcastRoom(p, { type: 'system', text: card }, { includeSelf: true, range: 6 });
    }
    if (text.startsWith('/')) {
      try {
        const reply = await handleCommand?.({ player: p, text, live });
        if (reply) send(ws, { type: 'system', text: reply });
      } catch (error) {
        send(ws, { type: 'error', message: error.message || 'Əmr icra edilmədi.' });
      }
      return;
    }
  }

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false; ws.ping();
    }
  }, 25_000);
  const fuelFlusher = setInterval(() => { for (const p of sessions.values()) flushFuel(p).catch(() => {}); }, FUEL_FLUSH_MS);
  heartbeat.unref(); fuelFlusher.unref();

  // ---------- REST qatının istifadə etdiyi API ----------
  const live = {
    get(serverId, accountId) { const ws = accounts.get(keyOf(serverId, accountId)); return ws ? sessions.get(ws) || null : null; },
    findByUsername(serverId, username) {
      const needle = String(username || '').toLowerCase();
      for (const p of sessions.values()) if (p.serverId === serverId && p.username.toLowerCase() === needle) return p;
      return null;
    },
    count(serverId) { return [...sessions.values()].filter((q) => q.serverId === serverId).length; },
    /** Oyunçu real yerində deyilsə (teleport / köhnə mövqe) gəlir əməliyyatını rədd etmək üçün. */
    isPresent(p, target, radius) {
      if (!p || !p.joined || !target) return false;
      const now = Date.now();
      if (now - p.lastState > 6000) return false;
      if (now - p.lastJump < TELEPORT_PENALTY_MS) return false;
      return isNearPosition(p, target, radius);
    },
    poiPresent(p, poiId, extra = 0) {
      const poi = POIS[poiId];
      return Boolean(poi) && this.isPresent(p, poi, poi.r + extra);
    },
    disconnect(serverId, accountId, code = 4001, reason = 'Disconnected') {
      const ws = accounts.get(keyOf(serverId, accountId));
      if (ws) ws.close(code, reason);
      return Boolean(ws);
    },
    setFrozen(p, value) { if (p) p.frozen = Boolean(value); if (p && value) send(this.socketOf(p), { type: 'reset', x: p.x, z: p.z }); },
    socketOf(p) { return accounts.get(keyOf(p.serverId, p.accountId)); },
    list(serverId) { return [...sessions.values()].filter((q) => q.serverId === serverId && q.joined); },
    teleport(p, x, z) { p.x = x; p.z = z; p.lastState = 0; this.notify(p, { type: 'reset', x, z }); },
    setInvisible(p, on) { p.inv = on; broadcastRoom(p, on ? { type: 'leave', id: p.id } : { type: 'join', player: publicView(p) }); },
    setWorld(serverId, patch) {
      worlds.set(serverId, { ...worldView(serverId), ...patch, at: Date.now() });
      broadcastServer(serverId, { type: 'world', ...worldView(serverId) });
    },
    setMuted(p, until) { if (p) p.mutedUntil = until; },
    setFuel(serverId, accountId, fuel) {
      const p = this.get(serverId, accountId);
      if (!p) return;
      p.fuel = clamp(num(fuel, 100), 0, 100); p.fuelDirty = false;
      send(this.socketOf(p), { type: 'fuel_update', fuel: Math.round(p.fuel) });
    },
    notify(p, data) { const ws = p && this.socketOf(p); if (ws) send(ws, data); },
    announce(serverId, text) { broadcastServer(serverId, { type: 'system', text }); },
    /** Fraksiya / növbə dəyişdikdə üniformanı DB-dən yenidən oxuyub hamıya yayır. */
    async refreshIdentity(serverId, accountId) {
      const p = this.get(serverId, accountId);
      if (!p) return null;
      const row = await runInServer(serverId, () => loadIdentity(p));
      if (!row) return null;
      applyIdentity(p, row);
      p.look = sanitizeLook(p.look, { uniform: p.uniform });
      if (p.joined) broadcastRoom(p, { type: 'look', id: p.id, look: p.look }, { includeSelf: true });
      this.notify(p, { type: 'identity', faction: p.faction, onDuty: p.onDuty, uniform: p.uniform });
      return p;
    },
    async close() {
      clearInterval(heartbeat); clearInterval(fuelFlusher);
      await Promise.all([...sessions.values()].map((p) => flushFuel(p).catch(() => {})));
      for (const ws of wss.clients) ws.close(1001, 'Server restarting');
    }
  };
  return live;
}
