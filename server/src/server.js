import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { WebSocketServer, WebSocket } from 'ws';

const { Pool } = pg;
const PORT = Number(process.env.PORT || 8080);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: true } : undefined });
const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
await pool.query(schema);
console.log('Database schema is ready.');

const app = express();
app.disable('x-powered-by');
app.use(helmet());
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, cb) => cb(null, !origin || !ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes(origin)),
  methods: ['GET', 'POST', 'PATCH'],
  maxAge: 600
}));
app.use(express.json({ limit: '16kb' }));

// IP üzrə sliding-window limit: giriş cəhdlərini və profil API-sini qoruyur.
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, value] of hits) if (value.reset < now) hits.delete(key);
  }, windowMs).unref();
  return (req, res, next) => {
    const key = req.ip, now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: message || 'Çox sorğu göndərildi. Bir az gözləyin.' });
    }
    next();
  };
}
app.set('trust proxy', 1);
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: 'Çox giriş cəhdi. 15 dəqiqə sonra yenidən yoxlayın.' }));
app.use('/api/profile', rateLimit({ windowMs: 60 * 1000, max: 120 }));
app.use('/api/friends', rateLimit({ windowMs: 60 * 1000, max: 120 }));

// Cached OpenStreetMap extract for the Baku playable area.
// Fetching map data server-side avoids browser CORS restrictions and protects Overpass from every-client requests.
const BAKU_MAP_BBOX = { south: 40.3585, west: 49.8250, north: 40.3725, east: 49.8450 };
let bakuMapCache = null;
let bakuMapCacheAt = 0;
let bakuMapPending = null;
app.get('/api/map/baku', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  if (bakuMapCache && Date.now() - bakuMapCacheAt < 6 * 60 * 60 * 1000) return res.json(bakuMapCache);
  try {
    if (!bakuMapPending) bakuMapPending = (async () => {
      const b = BAKU_MAP_BBOX;
      const query = `[out:json][timeout:25];(way["building"](${b.south},${b.west},${b.north},${b.east});way["highway"](${b.south},${b.west},${b.north},${b.east}););out tags geom;`;
      let lastError;
      for (const endpoint of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'User-Agent': 'AZLifeRP/0.1 (Baku open map prototype)' },
            body: 'data=' + encodeURIComponent(query),
            signal: AbortSignal.timeout(35000)
          });
          if (!response.ok) throw new Error('Overpass HTTP ' + response.status);
          const data = await response.json();
          if (!Array.isArray(data.elements) || data.elements.length < 20) throw new Error('Map extract is empty or incomplete');
          bakuMapCache = data;
          bakuMapCacheAt = Date.now();
          return data;
        } catch (error) { lastError = error; console.warn('Baku map source failed:', endpoint, error.message); }
      }
      throw lastError || new Error('No map source available');
    })();
    const data = await bakuMapPending;
    res.json(data);
  } catch (error) {
    console.error('Baku map request failed:', error.message);
    res.status(503).json({ error: 'Bakı xəritəsi hazırda əlçatan deyil. Bir az sonra yenidən yoxlayın.' });
  } finally { bakuMapPending = null; }
});

app.get('/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'az-life-rp' }); }
  catch { res.status(503).json({ ok: false }); }
});

app.post('/api/auth/register', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: 'İstifadəçi adı 3-24 simvol olmalı, yalnız hərf, rəqəm və _ qəbul edilir.' });
  if (password.length < 8 || password.length > 72) return res.status(400).json({ error: 'Şifrə 8-72 simvol olmalıdır.' });
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query('INSERT INTO players(username,password_hash) VALUES($1,$2) RETURNING id,username', [username, hash]);
    const player = result.rows[0];
    const token = jwt.sign({ sub: String(player.id), username: player.username }, JWT_SECRET, { expiresIn: '7d', issuer: 'az-life-rp' });
    res.status(201).json({ token, player });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Bu istifadəçi adı artıq mövcuddur.' });
    console.error('register failed', error.message); res.status(500).json({ error: 'Qeydiyyat mümkün olmadı.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  try {
    const result = await pool.query('SELECT id,username,password_hash FROM players WHERE username=$1', [username]);
    const player = result.rows[0];
    if (!player || !(await bcrypt.compare(password, player.password_hash))) return res.status(401).json({ error: 'İstifadəçi adı və ya şifrə yanlışdır.' });
    const token = jwt.sign({ sub: String(player.id), username: player.username }, JWT_SECRET, { expiresIn: '7d', issuer: 'az-life-rp' });
    res.json({ token, player: { id: player.id, username: player.username } });
  } catch (error) { console.error('login failed', error.message); res.status(500).json({ error: 'Giriş mümkün olmadı.' }); }
});


function requireAuth(req, res, next) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    req.player = jwt.verify(token, JWT_SECRET, { issuer: 'az-life-rp' });
    next();
  } catch { res.status(401).json({ error: 'Sessiya etibarsızdır. Yenidən daxil olun.' }); }
}
const JOBS = ['Polis', 'Həkim', 'Taksi', 'Market işçisi', 'Mexanik'];
async function ensureProfile(playerId) {
  await pool.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING', [playerId]);
}
function profilePayload(row) {
  return { cash: row.cash, bank: row.bank, job: row.job, taskProgress: row.task_progress, home: row.home, vehicle: row.vehicle, fuel: row.fuel, hair: row.hair, outfit: row.outfit };
}
app.get('/api/profile', requireAuth, async (req, res) => {
  try {
    await ensureProfile(req.player.sub);
    const result = await pool.query('SELECT cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit FROM player_profiles WHERE player_id=$1', [req.player.sub]);
    res.json({ profile: profilePayload(result.rows[0]) });
  } catch (error) { console.error('profile failed', error.message); res.status(500).json({ error: 'Profil yüklənmədi.' }); }
});
app.patch('/api/profile/job', requireAuth, async (req, res) => {
  const job = String(req.body?.job || '');
  if (!JOBS.includes(job)) return res.status(400).json({ error: 'Bu peşə mövcud deyil.' });
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query('UPDATE player_profiles SET job=$2,task_progress=0,updated_at=NOW() WHERE player_id=$1 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit', [req.player.sub, job]);
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('job update failed', error.message); res.status(500).json({ error: 'Peşə dəyişdirilmədi.' }); }
});
app.post('/api/profile/task', requireAuth, async (req, res) => {
  try {
    await ensureProfile(req.player.sub);
    const current = await pool.query('SELECT job FROM player_profiles WHERE player_id=$1', [req.player.sub]);
    if (!current.rows[0] || current.rows[0].job === 'İşsiz') return res.status(400).json({ error: 'Əvvəl peşə seçin.' });
    const workSites = { 'Polis': [-20,-19], 'Həkim': [20,-19], 'Taksi': [0,0], 'Market işçisi': [-20,20], 'Mexanik': [44,32] };
    const x = Number(req.body?.x), z = Number(req.body?.z), site = workSites[current.rows[0].job];
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.hypot(x-site[0], z-site[1]) > 14)
      return res.status(400).json({ error: 'Tapşırığı başlamaq üçün öz iş yerinə get.' });
    const r = await pool.query(`UPDATE player_profiles SET
      cash = cash + CASE WHEN task_progress = 2 THEN 250 ELSE 0 END,
      task_progress = CASE WHEN task_progress = 2 THEN 0 ELSE task_progress + 1 END,
      updated_at=NOW()
      WHERE player_id=$1 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit`, [req.player.sub]);
    res.json({ profile: profilePayload(r.rows[0]), rewarded: r.rows[0].task_progress === 0 });
  } catch (error) { console.error('task failed', error.message); res.status(500).json({ error: 'Tapşırıq qeydə alınmadı.' }); }
});
app.post('/api/profile/vehicle/buy', requireAuth, async (req, res) => {
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-3500,vehicle='Bakı Sedan',updated_at=NOW()
      WHERE player_id=$1 AND cash>=3500 AND vehicle IS NULL
      RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit`, [req.player.sub]);
    if (!r.rowCount) {
      const check = await pool.query('SELECT cash,vehicle FROM player_profiles WHERE player_id=$1', [req.player.sub]);
      return res.status(409).json({ error: check.rows[0].vehicle ? 'Artıq qarajında avtomobil var.' : 'Avtomobil üçün 3,500 ₼ lazımdır.' });
    }
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('vehicle purchase failed', error.message); res.status(500).json({ error: 'Avtomobil alınmadı.' }); }
});
app.post('/api/profile/home/rent', requireAuth, async (req, res) => {
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-1200,home='Mərkəz mənzili',updated_at=NOW()
      WHERE player_id=$1 AND cash>=1200 AND home IS NULL
      RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit`, [req.player.sub]);
    if (!r.rowCount) {
      const check = await pool.query('SELECT cash,home FROM player_profiles WHERE player_id=$1', [req.player.sub]);
      return res.status(409).json({ error: check.rows[0].home ? 'Artıq kirayə evin var.' : 'Kirayə üçün 1,200 ₼ lazımdır.' });
    }
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('home rent failed', error.message); res.status(500).json({ error: 'Ev kirayələnmədi.' }); }
});
app.post('/api/profile/bank', requireAuth, async (req, res) => {
  const amount = Number(req.body?.amount);
  const action = String(req.body?.action || '');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 50000 || !['deposit','withdraw'].includes(action))
    return res.status(400).json({ error: 'Məbləğ 1-50,000 ₼ arası olmalıdır.' });
  try {
    await ensureProfile(req.player.sub);
    const sql = action === 'deposit'
      ? 'UPDATE player_profiles SET cash=cash-$2,bank=bank+$2,updated_at=NOW() WHERE player_id=$1 AND cash >= $2 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit'
      : 'UPDATE player_profiles SET cash=cash+$2,bank=bank-$2,updated_at=NOW() WHERE player_id=$1 AND bank >= $2 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit';
    const r = await pool.query(sql, [req.player.sub, amount]);
    if (!r.rowCount) return res.status(409).json({ error: action === 'deposit' ? 'Nağd pulun kifayət etmir.' : 'Bank balansın kifayət etmir.' });
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('bank operation failed', error.message); res.status(500).json({ error: 'Bank əməliyyatı alınmadı.' }); }
});
app.post('/api/profile/fuel/refill', requireAuth, async (req, res) => {
  const x = Number(req.body?.x), z = Number(req.body?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.hypot(x + 44, z - 32) > 14)
    return res.status(400).json({ error: 'Yanacağı doldurmaq üçün yanacaqdoldurma məntəqəsinə get.' });
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-300,fuel=100,updated_at=NOW()
      WHERE player_id=$1 AND vehicle IS NOT NULL AND cash>=300 AND fuel<100
      RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit`, [req.player.sub]);
    if (!r.rowCount) return res.status(409).json({ error: 'Yanacaq doldurmaq üçün avtomobil, 300 ₼ və boş yanacaq çəni lazımdır.' });
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('fuel refill failed', error.message); res.status(500).json({ error: 'Yanacaq doldurulmadı.' }); }
});
app.post('/api/profile/fuel/use', requireAuth, async (req, res) => {
  const amount = Number(req.body?.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 5) return res.status(400).json({ error: 'Yanacaq sərfiyyatı düzgün deyil.' });
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET fuel=fuel-$2,updated_at=NOW()
      WHERE player_id=$1 AND vehicle IS NOT NULL AND fuel >= $2
      RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit`, [req.player.sub,amount]);
    if (!r.rowCount) return res.status(409).json({ error: 'Yanacaq bitib. Yanacaqdoldurma məntəqəsinə get.' });
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('fuel use failed', error.message); res.status(500).json({ error: 'Yanacaq sərfiyyatı qeydə alınmadı.' }); }
});
app.patch('/api/profile/appearance', requireAuth, async (req, res) => {
  const hair = ['Qara','Qəhvəyi','Sarışın'].includes(req.body?.hair) ? req.body.hair : null;
  const outfit = ['Şəhər geyimi','Klassik','Sport'].includes(req.body?.outfit) ? req.body.outfit : null;
  if (!hair && !outfit) return res.status(400).json({ error: 'Görünüş seçimi düzgün deyil.' });
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query('UPDATE player_profiles SET hair=COALESCE($2,hair),outfit=COALESCE($3,outfit),updated_at=NOW() WHERE player_id=$1 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,hair,outfit', [req.player.sub,hair,outfit]);
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('appearance update failed', error.message); res.status(500).json({ error: 'Görünüş yadda saxlanmadı.' }); }
});


app.get('/api/friends', requireAuth, async (req, res) => {
  try {
    const [friends, incoming] = await Promise.all([
      pool.query(`SELECT p.username FROM player_friends f JOIN players p ON p.id =
        CASE WHEN f.requester_id=$1 THEN f.addressee_id ELSE f.requester_id END
        WHERE (f.requester_id=$1 OR f.addressee_id=$1) AND f.status='accepted' ORDER BY p.username`, [req.player.sub]),
      pool.query(`SELECT p.username FROM player_friends f JOIN players p ON p.id=f.requester_id
        WHERE f.addressee_id=$1 AND f.status='pending' ORDER BY f.created_at DESC`, [req.player.sub])
    ]);
    res.json({ friends: friends.rows.map(r => r.username), incoming: incoming.rows.map(r => r.username) });
  } catch (error) { console.error('friends list failed', error.message); res.status(500).json({ error: 'Dost siyahısı yüklənmədi.' }); }
});
app.post('/api/friends/request', requireAuth, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username) || username.toLowerCase() === String(req.player.username).toLowerCase())
    return res.status(400).json({ error: 'Düzgün dost istifadəçi adı yazın.' });
  try {
    const target = await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)', [username]);
    if (!target.rowCount) return res.status(404).json({ error: 'Bu oyunçu tapılmadı.' });
    const targetId = String(target.rows[0].id);
    const exists = await pool.query('SELECT status FROM player_friends WHERE (requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1)', [req.player.sub,targetId]);
    if (exists.rowCount) return res.status(409).json({ error: exists.rows[0].status === 'accepted' ? 'Bu oyunçu artıq dostundur.' : 'Dostluq sorğusu artıq mövcuddur.' });
    await pool.query('INSERT INTO player_friends(requester_id,addressee_id) VALUES($1,$2)', [req.player.sub,targetId]);
    res.status(201).json({ ok: true, message: 'Dostluq sorğusu göndərildi.' });
  } catch (error) { console.error('friend request failed', error.message); res.status(500).json({ error: 'Dostluq sorğusu göndərilmədi.' }); }
});
app.post('/api/friends/accept', requireAuth, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  try {
    const r = await pool.query(`UPDATE player_friends f SET status='accepted'
      FROM players p WHERE f.requester_id=p.id AND f.addressee_id=$1 AND lower(p.username)=lower($2)
      AND f.status='pending' RETURNING f.requester_id`, [req.player.sub,username]);
    if (!r.rowCount) return res.status(404).json({ error: 'Gözləyən dostluq sorğusu tapılmadı.' });
    res.json({ ok: true, message: 'Artıq dostsunuz.' });
  } catch (error) { console.error('friend accept failed', error.message); res.status(500).json({ error: 'Sorğu qəbul edilmədi.' }); }
});

const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const clients = new Map();
const MAX_SPEED = 30;
const CHAT_MIN_INTERVAL = 700;
function send(ws, data) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function broadcast(data, except = null) {
  const raw = JSON.stringify(data);
  for (const client of wss.clients) if (client !== except && client.readyState === WebSocket.OPEN) client.send(raw);
}
server.on('upgrade', (req, socket, head) => {
  if (req.url?.split('?')[0] !== '/ws') return socket.destroy();
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  let payload;
  try { payload = jwt.verify(url.searchParams.get('token') || '', JWT_SECRET, { issuer: 'az-life-rp' }); }
  catch { ws.close(1008, 'Authentication required'); return; }
  const player = { id: String(payload.sub), username: payload.username, x: 0, y: 0, z: 0, room: 'baku' };
  // Eyni hesab üçün yalnız bir aktiv multiplayer sessiyası.
  for (const [other, info] of clients) if (info.id === player.id) other.close(4000, 'Signed in elsewhere');
  const state = { lastChat: 0, lastPosition: 0 };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  clients.set(ws, player);
  send(ws, { type: 'welcome', player, online: clients.size });
  broadcast({ type: 'presence', username: player.username, online: clients.size }, ws);
  ws.on('message', async raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); }
    catch { return send(ws, { type: 'error', error: 'Invalid JSON' }); }
    if (msg.type === 'chat') {
      const text = String(msg.text || '').trim().slice(0, 500);
      if (!text) return;
      const now = Date.now();
      if (now - state.lastChat < CHAT_MIN_INTERVAL) return send(ws, { type: 'error', error: 'Çox sürətli yazırsınız. Bir az gözləyin.' });
      state.lastChat = now;
      try {
        await pool.query('INSERT INTO chat_messages(player_id,username,message) VALUES($1,$2,$3)', [player.id, player.username, text]);
        broadcast({ type: 'chat', username: player.username, text, at: new Date().toISOString() });
      } catch { send(ws, { type: 'error', error: 'Mesaj göndərilmədi.' }); }
    } else if (msg.type === 'position') {
      const p = msg.position || {};
      const values = [p.x, p.y, p.z].map(Number);
      if (!values.every(Number.isFinite) || values.some(v => Math.abs(v) > 10000)) return;
      const now = Date.now();
      if (state.lastPosition) {
        const elapsed = Math.max(0.05, (now - state.lastPosition) / 1000);
        const distance = Math.hypot(values[0] - player.x, values[2] - player.z);
        if (distance / elapsed > MAX_SPEED) {
          send(ws, { type: 'position_reset', position: { x: player.x, y: player.y, z: player.z } });
          return;
        }
      }
      state.lastPosition = now;
      [player.x, player.y, player.z] = values;
      broadcast({ type: 'player_position', player }, ws);
    } else if (msg.type === 'emote') {
      const emote = String(msg.emote || '');
      if (!['dance', 'sit', 'wave'].includes(emote)) return;
      broadcast({ type: 'player_emote', username: player.username, emote }, ws);
    } else if (msg.type === 'voice_signal') {
      const target = [...clients.entries()].find(([, value]) => value.username === msg.to);
      if (target) send(target[0], { type: 'voice_signal', from: player.username, signal: msg.signal });
    }
  });
  ws.on('close', () => {
    clients.delete(ws);
    broadcast({ type: 'player_left', username: player.username, online: clients.size });
    broadcast({ type: 'presence', username: player.username, online: clients.size });
  });
});
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeat.unref();
server.listen(PORT, '0.0.0.0', () => console.log(`AZ Life RP server listening on ${PORT}`));

async function shutdown(signal) {
  console.log(`${signal} received, shutting down...`);
  clearInterval(heartbeat);
  for (const ws of wss.clients) ws.close(1001, 'Server restarting');
  server.close(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', error => console.error('unhandledRejection', error?.message || error));
