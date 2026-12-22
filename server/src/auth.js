import jwt from 'jsonwebtoken';
import { pool, pools, runInServer, SERVER_IDS, HttpError } from './db.js';

export const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('JWT_SECRET ən azı 32 simvolluq təsadüfi dəyər olmalıdır.');

const JWT_ISSUER = 'az-life-rp';
const JWT_ALGORITHMS = ['HS256'];

export function signToken(player, serverId) {
  return jwt.sign({ sub: String(player.id), username: player.username, serverId }, JWT_SECRET, { expiresIn: '7d', issuer: JWT_ISSUER, algorithm: 'HS256' });
}
export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET, { issuer: JWT_ISSUER, algorithms: JWT_ALGORITHMS });
}

/** async handler-lərdə atılan xətaları Express error middleware-inə ötürür. */
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function errorHandler(error, req, res, _next) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, ...error.extra });
  if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Sorğunun JSON formatı yanlışdır.' });
  if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Sorğu çox böyükdür.' });
  if (error?.code === 'SERVER_UNAVAILABLE') return res.status(503).json({ error: error.message });
  console.error(`${req.method} ${req.path} failed:`, error?.message || error);
  res.status(500).json({ error: 'Daxili server xətası.' });
}

/** Server seçimini (az1/tr1) oxuyub sorğunu həmin serverin DB kontekstində işlədir. */
export function serverSelector(req, res, next) {
  const requested = String(req.headers['x-game-server'] || 'az1').toLowerCase();
  if (!SERVER_IDS.includes(requested)) return res.status(400).json({ error: 'Server seçimi yanlışdır.' });
  if (!pools[requested]) return res.status(503).json({ error: requested === 'tr1' ? 'TR#1 serveri hələ aktiv edilməyib.' : 'Server hazır deyil.' });
  req.serverId = requested;
  runInServer(requested, next);
}

export async function requireAuth(req, res, next) {
  try {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const payload = verifyToken(token);
    if (payload.serverId !== req.serverId) throw new Error('Server mismatch');
    const account = await pool.query('SELECT username,role,banned_until FROM players WHERE id=$1', [payload.sub]);
    if (!account.rowCount) return res.status(401).json({ error: 'Hesab tapılmadı.' });
    const row = account.rows[0];
    if (row.banned_until && new Date(row.banned_until) > new Date()) return res.status(403).json({ error: 'Hesabın müvəqqəti bloklanıb.' });
    req.player = { sub: String(payload.sub), username: row.username, role: row.role, serverId: payload.serverId };
    next();
  } catch (error) {
    if (error?.code === 'SERVER_UNAVAILABLE') return next(error);
    if (error?.name && /JsonWebToken|TokenExpired|NotBefore/.test(error.name) || error?.message === 'Server mismatch') {
      return res.status(401).json({ error: 'Sessiya etibarsızdır. Yenidən daxil olun.' });
    }
    next(error);
  }
}

/** Sürüşən pəncərəli (sliding window) limit. `key(req)` limitin kimin üzərində hesablandığını seçir. */
export function rateLimit({ windowMs, max, message, key = (req) => req.ip }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, Math.max(windowMs, 10_000)).unref();
  return (req, res, next) => {
    const k = key(req); const now = Date.now();
    const entry = hits.get(k);
    if (!entry || entry.reset < now) { hits.set(k, { count: 1, reset: now + windowMs }); return next(); }
    if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: message || 'Çox sorğu göndərildi. Bir az gözləyin.' });
    }
    next();
  };
}
