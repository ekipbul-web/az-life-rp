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
app.use(cors({ origin: true }));
app.use(express.json({ limit: '16kb' }));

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

const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const clients = new Map();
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
  clients.set(ws, player);
  send(ws, { type: 'welcome', player, online: clients.size });
  broadcast({ type: 'presence', username: player.username, online: clients.size }, ws);
  ws.on('message', async raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', error: 'Invalid JSON' }); }
    if (msg.type === 'chat') {
      const text = String(msg.text || '').trim().slice(0, 500);
      if (!text) return;
      try {
        await pool.query('INSERT INTO chat_messages(player_id,username,message) VALUES($1,$2,$3)', [player.id, player.username, text]);
        broadcast({ type: 'chat', username: player.username, text, at: new Date().toISOString() });
      } catch { send(ws, { type: 'error', error: 'Mesaj göndərilmədi.' }); }
    } else if (msg.type === 'position') {
      const p = msg.position || {};
      const values = [p.x, p.y, p.z].map(Number);
      if (!values.every(Number.isFinite) || values.some(v => Math.abs(v) > 10000)) return;
      [player.x, player.y, player.z] = values;
      broadcast({ type: 'player_position', player }, ws);
    } else if (msg.type === 'voice_signal') {
      // Signaling relay only: clients still need a WebRTC-capable voice implementation.
      const target = [...clients.entries()].find(([, value]) => value.username === msg.to);
      if (target) send(target[0], { type: 'voice_signal', from: player.username, signal: msg.signal });
    }
  });
  ws.on('close', () => { clients.delete(ws); broadcast({ type: 'presence', username: player.username, online: clients.size }); });
});
server.listen(PORT, '0.0.0.0', () => console.log(`AZ Life RP server listening on ${PORT}`));
