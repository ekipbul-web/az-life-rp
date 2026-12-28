import bcrypt from 'bcryptjs';
import { pool, HttpError } from '../db.js';
import { signToken, wrap, rateLimit } from '../auth.js';
import { normalizeUsername } from '../game-rules.js';

// Mövcud olmayan istifadəçi üçün də bcrypt müqayisəsi aparılır (vaxt fərqi ilə hesab aşkarlanmasın).
const DUMMY_HASH = bcrypt.hashSync('az-life-rp-dummy-password', 12);

const ipLimiter = rateLimit({ windowMs: 15 * 60_000, max: 120, message: 'Bu şəbəkədən çox sorğu göndərildi. Bir az sonra yenidən yoxlayın.' });
const pairLimiter = rateLimit({
  windowMs: 15 * 60_000, max: 15,
  message: 'Çox sayda cəhd edildi. 15 dəqiqə sonra yenidən yoxlayın.',
  key: (req) => `${req.ip}|${normalizeUsername(req.body?.username)}`
});
// Paylanmış (müxtəlif IP-lərdən) brute-force-a qarşı istifadəçi adı üzrə yüksək hədd.
const userLimiter = rateLimit({
  windowMs: 15 * 60_000, max: 100,
  message: 'Bu istifadəçi adı üçün çox cəhd edildi. Bir az sonra yenidən yoxlayın.',
  key: (req) => `u|${normalizeUsername(req.body?.username)}`
});
const registerLimiter = rateLimit({ windowMs: 60 * 60_000, max: 10, message: 'Bu şəbəkədən çox hesab yaradılıb. Sonra yenidən yoxlayın.' });

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_HOSTNAMES = (process.env.TURNSTILE_HOSTNAMES || 'forum.azerplife.cc.cd,azerplife.cc.cd')
  .split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);

// Yalnız rəsmi brauzer saytlarından gələn auth sorğuları CAPTCHA ilə yoxlanılır.
// Native oyun müştərilərində Origin olmur və onların giriş axını dəyişmir.
async function verifyTurnstile(req, expectedAction) {
  const origin = String(req.get('origin') || '');
  if (!origin) return; // Native Android müştərisi.
  let hostname;
  try { hostname = new URL(origin).hostname.toLowerCase(); }
  catch { throw new HttpError(403, 'Sorğunun mənbəyi etibarlı deyil.'); }
  if (!TURNSTILE_HOSTNAMES.includes(hostname)) {
    throw new HttpError(403, 'Bu saytdan girişə icazə verilmir.');
  }

  const secret = process.env.TURNSTILE_SECRET_KEY;
  const token = String(req.body?.turnstileToken || '');
  if (!secret) throw new HttpError(503, 'CAPTCHA xidməti hələ konfiqurasiya edilməyib.');
  if (!token || token.length > 2048) throw new HttpError(400, 'Robot yoxlamasını tamamlayın.');

  let result;
  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: req.ip }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('Turnstile HTTP error');
    result = await response.json();
  } catch {
    throw new HttpError(503, 'Robot yoxlaması hazırda əlçatan deyil. Yenidən cəhd edin.');
  }

  if (result?.success !== true ||
      result?.action !== expectedAction ||
      !TURNSTILE_HOSTNAMES.includes(String(result?.hostname || '').toLowerCase())) {
    throw new HttpError(403, 'Robot yoxlaması uğursuz oldu. Yenidən doğrulayın.');
  }
}

export function registerAuthRoutes(app) {
  app.use('/api/auth', ipLimiter, pairLimiter, userLimiter);

  app.post('/api/auth/register', registerLimiter, wrap(async (req, res) => {
    await verifyTurnstile(req, 'register');
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) throw new HttpError(400, 'İstifadəçi adı 3-24 simvol olmalı, yalnız hərf, rəqəm və _ qəbul edilir.');
    if (password.length < 8 || password.length > 72) throw new HttpError(400, 'Şifrə 8-72 simvol olmalıdır.');
    try {
      const hash = await bcrypt.hash(password, 12);
      const result = await pool.query('INSERT INTO players(username,password_hash) VALUES($1,$2) RETURNING id,username', [username, hash]);
      const player = result.rows[0];
      await pool.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING', [player.id]);
      res.status(201).json({ token: signToken(player, req.serverId), player: { id: String(player.id), username: player.username } });
    } catch (error) {
      if (error.code === '23505') throw new HttpError(409, 'Bu istifadəçi adı artıq mövcuddur.');
      throw error;
    }
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    await verifyTurnstile(req, 'login');
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    if (!username || password.length > 72) throw new HttpError(401, 'İstifadəçi adı və ya şifrə yanlışdır.');
    const result = await pool.query('SELECT id,username,password_hash,banned_until,ban_reason FROM players WHERE lower(username)=lower($1) ORDER BY id ASC LIMIT 1', [username]);
    const player = result.rows[0];
    const ok = await bcrypt.compare(password, player?.password_hash || DUMMY_HASH);
    if (!player || !ok) throw new HttpError(401, 'İstifadəçi adı və ya şifrə yanlışdır.');
    if (player.banned_until && new Date(player.banned_until) > new Date()) {
      throw new HttpError(403, player.ban_reason ? `Hesabın bloklanıb: ${player.ban_reason}` : 'Hesabın müvəqqəti bloklanıb.');
    }
    res.json({ token: signToken(player, req.serverId), player: { id: String(player.id), username: player.username } });
  }));
}
