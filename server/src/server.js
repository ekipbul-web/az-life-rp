import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { createServer } from 'node:http';
import { pool, pools, initSchema } from './db.js';
import { JWT_SECRET, errorHandler, serverSelector } from './auth.js';
import { sendDiscord } from './discord.js';
import { attachRealtime } from './realtime.js';
import { handleChatCommand } from './moderation.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerProfileRoutes } from './routes/profile.js';
import { registerWorkRoutes } from './routes/work.js';
import { registerFactionRoutes } from './routes/factions.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerForumRoutes } from './routes/forum.js';

const PORT = Number(process.env.PORT || 8080);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
if (!ALLOWED_ORIGINS.length) console.warn('XƏBƏRDARLIQ: ALLOWED_ORIGINS boşdur — bütün mənşələrə icazə verilir. İstehsalda təyin edin (məs. https://localhost,capacitor://localhost).');
void JWT_SECRET;

await initSchema();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin: (origin, cb) => cb(null, !origin || !ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes(origin)),
  methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Game-Server'],
  maxAge: 600
}));
app.use(express.json({ limit: '32kb' }));

const server = createServer(app);
const live = attachRealtime(server, { jwtSecret: JWT_SECRET, allowedOrigins: ALLOWED_ORIGINS, handleCommand: (ctx) => handleChatCommand(ctx) });
const announceInGame = live.announce;
live.announce = (serverId, text) => { announceInGame(serverId, text); sendDiscord(serverId, text); };

app.get('/health', serverSelector, async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'az-life-rp', server: req.serverId, online: live.count(req.serverId) }); }
  catch { res.status(503).json({ ok: false }); }
});

app.use('/api', serverSelector);
registerAuthRoutes(app);
registerProfileRoutes(app, { live });
registerWorkRoutes(app, { live });
registerFactionRoutes(app, { live });
registerAdminRoutes(app, { live });
registerForumRoutes(app, { live });
app.use('/api', (req, res) => res.status(404).json({ error: 'Belə API ünvanı yoxdur.' }));
app.use(errorHandler);

server.listen(PORT, '0.0.0.0', () => console.log(`AZ Life RP server listening on ${PORT}`));

let closing = false;
async function shutdown(signal) {
  if (closing) return; closing = true;
  console.log(`${signal} received, shutting down...`);
  setTimeout(() => process.exit(1), 10_000).unref();
  await live.close().catch(() => {});
  server.close(async () => { await pool.end().catch(() => {}); process.exit(0); });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (error) => console.error('unhandledRejection', error?.message || error));
void pools;
