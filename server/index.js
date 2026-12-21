import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.PORT || 10000);
const MAX_CLIENTS = 50;
const rooms = new Map();
const clients = new Map();

const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'az-life-rp-multiplayer', players: clients.size, rooms: rooms.size }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('AZ Life RP realtime server');
});
const wss = new WebSocketServer({ server, maxPayload: 4096 });

function safeName(value) {
  return String(value || 'Oyunçu').replace(/[^\p{L}\p{M}\s'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Oyunçu';
}
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function broadcast(room, data, except = null) {
  for (const ws of rooms.get(room)?.values() || []) if (ws !== except) send(ws, data);
}
function leave(ws) {
  const p = clients.get(ws);
  if (!p) return;
  const room = rooms.get(p.room);
  room?.delete(p.id);
  if (room?.size === 0) rooms.delete(p.room);
  clients.delete(ws);
  broadcast(p.room, { type: 'leave', id: p.id });
}
function snapshot(room) {
  return [...(rooms.get(room)?.values() || [])].map((p) => ({
    id: p.id, name: p.name, x: p.x, z: p.z, h: p.h, car: p.car,
    look: p.look
  }));
}

wss.on('connection', (ws) => {
  if (clients.size >= MAX_CLIENTS) {
    send(ws, { type: 'error', message: 'Server doludur. Bir az sonra yenidən yoxla.' });
    ws.close(1013, 'Server full');
    return;
  }
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (clients.has(ws)) return;
      const room = String(msg.room || 'baku-1').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'baku-1';
      const id = randomUUID();
      const p = {
        id, room, name: safeName(msg.name), x: 0, z: 0, h: 0, car: false,
        look: msg.look && typeof msg.look === 'object' ? {
          skin: Math.max(0, Math.min(3, Number(msg.look.skin) || 0)),
          hair: Math.max(0, Math.min(3, Number(msg.look.hair) || 0)),
          shirt: /^#[0-9a-f]{6}$/i.test(msg.look.shirt) ? msg.look.shirt : '#1e3a8a',
          pants: /^#[0-9a-f]{6}$/i.test(msg.look.pants) ? msg.look.pants : '#1f2937',
          jacket: !!msg.look.jacket
        } : null,
        lastUpdate: 0, lastChat: 0
      };
      if (!rooms.has(room)) rooms.set(room, new Map());
      rooms.get(room).set(id, p); clients.set(ws, p);
      send(ws, { type: 'welcome', id, players: snapshot(room).filter((q) => q.id !== id) });
      broadcast(room, { type: 'join', player: { id, name: p.name, x: p.x, z: p.z, h: p.h, car: p.car, look: p.look } }, ws);
      return;
    }

    const p = clients.get(ws);
    if (!p) return;
    if (msg.type === 'state') {
      const now = Date.now();
      if (now - p.lastUpdate < 70) return;
      p.lastUpdate = now;
      const x = Number(msg.x), z = Number(msg.z), h = Number(msg.h);
      if (![x, z, h].every(Number.isFinite) || Math.abs(x) > 2000 || Math.abs(z) > 2000 || Math.abs(h) > 100) return;
      p.x = x; p.z = z; p.h = h; p.car = !!msg.car;
      broadcast(p.room, { type: 'state', player: { id: p.id, x, z, h, car: p.car } }, ws);
    } else if (msg.type === 'chat') {
      const now = Date.now();
      if (now - p.lastChat < 900) return;
      p.lastChat = now;
      const text = String(msg.text || '').replace(/[<>]/g, '').trim().slice(0, 120);
      if (text) broadcast(p.room, { type: 'chat', id: p.id, name: p.name, text });
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 25000);
wss.on('close', () => clearInterval(heartbeat));
server.listen(PORT, '0.0.0.0', () => console.log('AZ Life RP realtime server listening on', PORT));
