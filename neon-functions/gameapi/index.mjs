import pg from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
  ssl: { rejectUnauthorized: false }
});
pool.on('error', (error) => console.error('Postgres pool error:', error?.message || error));

const JWT_SECRET = process.env.JWT_SECRET || '';
const SERVER_ID = String(process.env.SERVER_ID || 'az1').toLowerCase();
// Capacitor Android WebView normally sends Origin: https://localhost.
const ALLOWED_ORIGINS = [...new Set([
  ...(process.env.ALLOWED_ORIGINS || 'https://azerplife.cc.cd,https://www.azerplife.cc.cd,https://forum.azerplife.cc.cd').split(',').map((x) => x.trim()).filter(Boolean),
  'capacitor://localhost',
  'https://localhost',
  'http://localhost'
])];
const TURNSTILE_HOSTNAMES = (process.env.TURNSTILE_HOSTNAMES || 'azerplife.cc.cd,www.azerplife.cc.cd,forum.azerplife.cc.cd')
  .split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const hits = new Map();
const DUMMY_HASH = bcrypt.hashSync('az-life-rp-dummy-password', 12);
const EMAIL_SENDER = { name: 'AZ Life RP', email: 'info@azerplife.cc.cd' };
const APP_ORIGIN = String(process.env.APP_ORIGIN || 'https://azerplife.cc.cd').replace(/\\/$/, '');
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function sendAccountEmail(to, subject, htmlContent) {
  const key = process.env.BREVO_API_KEY || '';
  if (!key) throw Object.assign(new Error('E-poçt göndərmə xidməti hələ konfiqurasiya edilməyib.'), { status: 503 });
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: EMAIL_SENDER, to: [{ email: to }], subject, htmlContent }),
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('Brevo email rejected:', response.status, detail.slice(0, 300));
    throw Object.assign(new Error('E-poçt göndərilmədi. Bir az sonra yenidən cəhd edin.'), { status: 502 });
  }
}
async function createAccountToken(player, purpose) {
  const raw = randomBytes(32).toString('base64url');
  const hours = purpose === 'verify' ? 24 : 1;
  await pool.query("UPDATE account_email_tokens SET used_at=NOW() WHERE player_id=$1 AND purpose=$2 AND used_at IS NULL", [player.id, purpose]);
  await pool.query("INSERT INTO account_email_tokens(player_id,token_hash,purpose,expires_at) VALUES($1,$2,$3,NOW()+($4::int * INTERVAL '1 hour'))",
    [player.id, sha256(raw), purpose, hours]);
  const link = purpose === 'verify'
    ? APP_ORIGIN + '/?verifyEmail=' + encodeURIComponent(raw)
    : APP_ORIGIN + '/?resetPassword=' + encodeURIComponent(raw);
  const safeName = escapeHtml(player.username);
  const title = purpose === 'verify' ? 'E-poçt ünvanını təsdiqlə' : 'Şifrənı yenilə';
  const action = purpose === 'verify' ? 'E-poçtu təsdiqlə' : 'Yeni şifrə təyin et';
  const intro = purpose === 'verify'
    ? 'AZ Life RP hesabını aktivləşdirmək üçün e-poçt ünvanını təsdiqlə.'
    : 'AZ Life RP hesabın üçün şifrə yeniləmə sorğusu aldıq.';
  await sendAccountEmail(player.email, 'AZ Life RP — ' + title,
    '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:28px;background:#0b1220;color:#f8fafc;border-radius:16px"><h2>AZ LIFE RP</h2><p>Salam, <b>' + safeName + '</b>!</p><p>' + intro + '</p><p><a href="' + link + '" style="display:inline-block;padding:13px 20px;background:#2563eb;color:#fff;text-decoration:none;border-radius:9px">' + action + '</a></p><p style="color:#94a3b8;font-size:13px">Link ' + (purpose === 'verify' ? '24 saat' : '1 saat') + ' ərzində etibarlıdır. Sorğunu sən etməmisənsə, bu məktubu nəzərə alma.</p></div>');
}


function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}
function corsHeaders(origin) {
  if (!origin) return {};
  if (!ALLOWED_ORIGINS.includes(origin)) return null;
  return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS', 'access-control-allow-headers': 'Content-Type,Authorization,X-Game-Server', 'access-control-max-age': '600', vary: 'Origin' };
}
function limited(key, max, windowMs) {
  const now = Date.now();
  let v = hits.get(key);
  if (!v || v.until < now) { v = { count: 0, until: now + windowMs }; hits.set(key, v); }
  v.count++;
  return v.count <= max;
}
function signToken(player) {
  if (JWT_SECRET.length < 32) throw new Error('JWT_SECRET missing or too short');
  return jwt.sign({ sub: String(player.id), username: player.username, serverId: SERVER_ID }, JWT_SECRET, { expiresIn: '7d', issuer: 'az-life-rp', algorithm: 'HS256' });
}
async function banDetails(player) {
  const log = await pool.query(`SELECT a.username AS admin_name,a.role AS admin_role,l.created_at
    FROM admin_action_logs l LEFT JOIN players a ON a.id=l.actor_id
    WHERE l.target_id=$1 AND l.action='ban' ORDER BY l.id DESC LIMIT 1`, [player.id]);
  const row = log.rows[0] || {};
  const until = player.banned_until ? new Date(player.banned_until) : null;
  return { username: player.username, reason: player.ban_reason || 'Qayda pozuntusu', adminName: row.admin_name || 'Admin heyəti',
    adminRole: row.admin_role || 'Yetkili', startedAt: row.created_at || null, expiresAt: until?.toISOString() || null,
    permanent: !until, remainingMs: until ? Math.max(0, until.getTime()-Date.now()) : null };
}
async function auth(request) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  let payload;
  try { payload = jwt.verify(token, JWT_SECRET, { issuer: 'az-life-rp', algorithms: ['HS256'] }); }
  catch { return { error: json({ error: 'Sessiya etibarsızdır. Yenidən daxil olun.' }, 401) }; }
  if (payload.serverId !== SERVER_ID) return { error: json({ error: 'Server seçimi yanlışdır.' }, 401) };
  const q = await pool.query('SELECT id,username,role,banned_until,ban_reason,muted_until FROM players WHERE id=$1', [payload.sub]);
  if (!q.rowCount) return { error: json({ error: 'Hesab tapılmadı.' }, 401) };
  const player = q.rows[0];
  if (player.banned_until && new Date(player.banned_until) > new Date()) return { error: json({ error: 'Hesabınız bloklanıb.', ban: await banDetails(player) }, 403) };
  return { player };
}
async function verifyTurnstile(request, body, action) {
  const origin = request.headers.get('origin') || '';
  // Capacitor Android WebView uses localhost as its trusted app origin.
  // Native app requests do not run the browser Turnstile challenge.
  if (!origin || origin === 'capacitor://localhost' || origin === 'https://localhost' || origin === 'http://localhost') return null;
  let hostname;
  try { hostname = new URL(origin).hostname.toLowerCase(); } catch { return json({ error: 'Sorğunun mənbəyi etibarlı deyil.' }, 403); }
  if (!ALLOWED_ORIGINS.includes(origin) || !TURNSTILE_HOSTNAMES.includes(hostname)) return json({ error: 'Bu saytdan girişə icazə verilmir.' }, 403);
  const secret = process.env.TURNSTILE_SECRET_KEY || '';
  const token = String(body.turnstileToken || '');
  if (!secret) return json({ error: 'CAPTCHA xidməti hələ konfiqurasiya edilməyib.' }, 503);
  if (!token || token.length > 2048) return json({ error: 'Robot yoxlamasını tamamlayın.' }, 400);
  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(8000)
    });
    const result = await response.json();
    if (!response.ok || result?.success !== true || result?.action !== action || !TURNSTILE_HOSTNAMES.includes(String(result?.hostname || '').toLowerCase())) {
      return json({ error: 'Robot yoxlaması uğursuz oldu. Yenidən doğrulayın.' }, 403);
    }
  } catch { return json({ error: 'Robot yoxlaması hazırda əlçatan deyil.' }, 503); }
  return null;
}
async function readBody(request) {
  const text = await request.text();
  if (text.length > 32768) throw Object.assign(new Error('Sorğu çox böyükdür.'), { status: 413 });
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('Sorğunun JSON formatı yanlışdır.'), { status: 400 }); }
}
const PROFILE_COLS = 'cash,bank,job,task_progress,home,vehicle,selected_vehicle,owned_vehicles,mission_completed_count,fuel,has_license,hair,outfit';
function profilePayload(row) {
  return { cash: Number(row.cash), bank: Number(row.bank), job: row.job, taskProgress: row.task_progress, home: row.home,
    vehicle: row.vehicle, selectedVehicle: row.selected_vehicle || 'modern', ownedVehicles: row.owned_vehicles || [],
    missionCount: Number(row.mission_completed_count || 0), fuel: Number(row.fuel), license: Boolean(row.has_license), hair: row.hair, outfit: row.outfit };
}
const RP_PURCHASES = {
  water:{price:1,effects:{thirst:35}}, bread:{price:2,effects:{hunger:25}}, sandwich:{price:4,effects:{hunger:45}},
  cola:{price:2,effects:{thirst:25,energy:6}}, chocolate:{price:2,effects:{hunger:10,energy:10}},
  energy_drink:{price:3,effects:{energy:35,thirst:10}}, tea:{price:2,effects:{thirst:25,energy:12}},
  shekerbura:{price:3,effects:{hunger:20,energy:8}}, dushbara:{price:8,effects:{hunger:60}},
  plov:{price:9,effects:{hunger:75}}, kebab:{price:11,effects:{hunger:80,energy:5}},
  apple:{price:1,effects:{hunger:12,thirst:8}}, ayran:{price:2,effects:{thirst:40}},
  qutab:{price:4,effects:{hunger:40}}, treatment:{price:25,effects:{health:100}}, license:{price:60,effects:{}}
};
const clampVital = v => Math.max(0,Math.min(100,Number.isFinite(Number(v))?Number(v):100));
function addVitalEffects(state,effects,now=Date.now()){
  const dt=Math.max(0,Math.min(300,(now-(Number(state.vitalsAt)||now))/1000));
  const v={...state,hunger:clampVital(state.hunger)-dt*.05,thirst:clampVital(state.thirst)-dt*.07,energy:clampVital(state.energy)-dt*.035};
  const starving=v.hunger<=0||v.thirst<=0||v.energy<=0, fed=v.hunger>50&&v.thirst>50&&v.energy>30;
  v.health=clampVital(state.health)+dt*(starving ? -0.6 : fed ? 0.12 : 0);
  for(const [k,n] of Object.entries(effects||{})) if(['health','hunger','thirst','energy'].includes(k)) v[k]=clampVital(v[k]+Number(n||0));
  v.vitalsAt=now;
  if(state.downedAt&&v.health>0)v.downedAt=0;
  return v;
}
const GAME_POIS={gas:{x:62,z:-12.8,r:10},police:{x:62,z:50,r:18}};

async function ensureProfile(id) {
  await pool.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING', [id]);
}
async function route(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  if (method === 'GET' && path === '/health') {
    try {
      const q = await pool.query('SELECT current_database() AS name');
      return json({ ok: true, service: 'AZ Life RP Game API', runtime: 'nodejs24', database: 'connected', databaseName: q.rows[0].name, server: SERVER_ID, serverTime: new Date().toISOString() });
    } catch (e) { console.error('health db:', e.message); return json({ ok: false, service: 'AZ Life RP Game API', database: 'disconnected' }, 503); }
  }
  if (method === 'GET' && path === '/') return json({ ok: true, service: 'AZ Life RP Game API', server: SERVER_ID });

  if (path === '/api/auth/register' && method === 'POST') {
    if (!limited('reg:' + (request.headers.get('cf-connecting-ip') || 'unknown'), 10, 3600000)) return json({ error: 'Bu şəbəkədən çox hesab yaradılıb. Sonra yenidən yoxlayın.' }, 429);
    const body = await readBody(request);
    const captcha = await verifyTurnstile(request, body, 'register'); if (captcha) return captcha;
    const username = String(body.username || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return json({ error: 'İstifadəçi adı 3-24 simvol olmalı, yalnız hərf, rəqəm və _ qəbul edilir.' }, 400);
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email) || email.length > 254) return json({ error: 'Düzgün e-poçt ünvanı daxil edin.' }, 400);
    if (password.length < 8 || password.length > 72) return json({ error: 'Şifrə 8-72 simvol olmalıdır.' }, 400);
    if (!limited('pair:' + username.toLowerCase(), 15, 900000)) return json({ error: 'Çox sayda cəhd edildi. Bir az sonra yenidən yoxlayın.' }, 429);
    const hash = await bcrypt.hash(password, 12);
    try {
      const q = await pool.query('INSERT INTO players(username,password_hash,email) VALUES($1,$2,$3) RETURNING id,username,email', [username, hash, email]);
      const player = q.rows[0];
      await ensureProfile(player.id);
      await createAccountToken(player, 'verify');
      return json({ verificationRequired: true, message: 'Təsdiq linki e-poçt ünvanına göndərildi. Hesaba daxil olmaq üçün e-poçtunu təsdiqlə.' }, 201);
    } catch (e) {
      if (e.code === '23505') return json({ error: e.constraint?.includes('email') || String(e.detail || '').includes('email') ? 'Bu e-poçt ünvanı artıq istifadə olunur.' : 'Bu istifadəçi adı artıq mövcuddur.' }, 409);
      throw e;
    }
  }
  if (path === '/api/auth/verify-email' && method === 'POST') {
    const body = await readBody(request), token = String(body.token || '');
    if (token.length < 32 || token.length > 128) return json({ error: 'Təsdiq linki düzgün deyil.' }, 400);
    const q = await pool.query("SELECT t.id,t.player_id FROM account_email_tokens t WHERE t.token_hash=$1 AND t.purpose='verify' AND t.used_at IS NULL AND t.expires_at>NOW() LIMIT 1", [sha256(token)]);
    if (!q.rowCount) return json({ error: 'Təsdiq linkinin vaxtı bitib və ya link artıq istifadə olunub.' }, 400);
    await pool.query('UPDATE players SET email_verified_at=NOW() WHERE id=$1 AND email IS NOT NULL', [q.rows[0].player_id]);
    await pool.query('UPDATE account_email_tokens SET used_at=NOW() WHERE id=$1', [q.rows[0].id]);
    return json({ ok: true, message: 'E-poçt ünvanı təsdiqləndi. İndi oyuna daxil ola bilərsən.' });
  }
  if (path === '/api/auth/resend-verification' && method === 'POST') {
    const body = await readBody(request), email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email) || email.length > 254) return json({ error: 'Düzgün e-poçt ünvanı daxil edin.' }, 400);
    const q = await pool.query('SELECT id,username,email,email_verified_at FROM players WHERE lower(email)=lower($1) LIMIT 1', [email]);
    if (q.rowCount && !q.rows[0].email_verified_at) await createAccountToken(q.rows[0], 'verify');
    return json({ ok: true, message: 'Əgər bu ünvana təsdiqlənməmiş hesab bağlıdırsa, yeni link göndərildi.' });
  }
  if (path === '/api/auth/forgot-password' && method === 'POST') {
    const body = await readBody(request), email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email) || email.length > 254) return json({ error: 'Düzgün e-poçt ünvanı daxil edin.' }, 400);
    const q = await pool.query('SELECT id,username,email,email_verified_at FROM players WHERE lower(email)=lower($1) LIMIT 1', [email]);
    if (q.rowCount && q.rows[0].email_verified_at) await createAccountToken(q.rows[0], 'reset');
    return json({ ok: true, message: 'Əgər təsdiqlənmiş hesab bu ünvana bağlıdırsa, şifrə yeniləmə linki göndərildi.' });
  }
  if (path === '/api/auth/reset-password' && method === 'POST') {
    const body = await readBody(request), token = String(body.token || ''), password = String(body.password || '');
    if (password.length < 8 || password.length > 72) return json({ error: 'Yeni şifrə 8-72 simvol olmalıdır.' }, 400);
    if (token.length < 32 || token.length > 128) return json({ error: 'Şifrə yeniləmə linki düzgün deyil.' }, 400);
    const q = await pool.query("SELECT id,player_id FROM account_email_tokens WHERE token_hash=$1 AND purpose='reset' AND used_at IS NULL AND expires_at>NOW() LIMIT 1", [sha256(token)]);
    if (!q.rowCount) return json({ error: 'Şifrə yeniləmə linkinin vaxtı bitib və ya artıq istifadə olunub.' }, 400);
    const hash = await bcrypt.hash(password, 12);
    await pool.query('UPDATE players SET password_hash=$2 WHERE id=$1', [q.rows[0].player_id, hash]);
    await pool.query("UPDATE account_email_tokens SET used_at=NOW() WHERE player_id=$1 AND purpose='reset' AND used_at IS NULL", [q.rows[0].player_id]);
    return json({ ok: true, message: 'Şifrə uğurla yeniləndi. İndi yeni şifrə ilə daxil ol.' });
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const body = await readBody(request);
    const captcha = await verifyTurnstile(request, body, 'login'); if (captcha) return captcha;
    const username = String(body.username || '').trim(); const password = String(body.password || '');
    if (!username || password.length > 72) return json({ error: 'İstifadəçi adı və ya şifrə yanlışdır.' }, 401);
    if (!limited('login:' + username.toLowerCase(), 15, 900000)) return json({ error: 'Çox sayda cəhd edildi. 15 dəqiqə sonra yenidən yoxlayın.' }, 429);
    const q = await pool.query('SELECT id,username,password_hash,email,email_verified_at,banned_until,ban_reason FROM players WHERE lower(username)=lower($1) ORDER BY id ASC LIMIT 1', [username]);
    const player = q.rows[0];
    const ok = await bcrypt.compare(password, player?.password_hash || DUMMY_HASH);
    if (!player || !ok) return json({ error: 'İstifadəçi adı və ya şifrə yanlışdır.' }, 401);
    if (player.email && !player.email_verified_at) return json({ error: 'E-poçt ünvanını təsdiqləməlisən. Gələnlər və Spam qovluğunu yoxla.' }, 403);
    if (player.banned_until && new Date(player.banned_until) > new Date()) return json({ error: 'Hesabınız bloklanıb.', ban: await banDetails(player) }, 403);
    return json({ token: signToken(player), player: { id: String(player.id), username: player.username } });
  }
  if (path === '/api/profile' || path.startsWith('/api/profile/')) {
    const a = await auth(request); if (a.error) return a.error;
    const id = a.player.id;
    if (path === '/api/profile' && method === 'GET') {
      await ensureProfile(id);
      const [p, m] = await Promise.all([
        pool.query('SELECT ' + PROFILE_COLS + ' FROM player_profiles WHERE player_id=$1', [id]),
        pool.query('SELECT faction_key,rank_key,on_duty FROM faction_members WHERE player_id=$1', [id])
      ]);
      const f = m.rows[0];
      return json({ profile: profilePayload(p.rows[0]), moderation:{mutedUntil:a.player.muted_until||null}, identity: { faction: f?.faction_key || null, rank: f?.rank_key || null, onDuty: Boolean(f?.on_duty), uniform: f?.on_duty && ['police','ems','news'].includes(f.faction_key) ? f.faction_key : null } });
    }
    if (path === '/api/profile/game-state' && method === 'GET') {
      await ensureProfile(id);
      const [p, identityRows] = await Promise.all([
        pool.query('SELECT game_state,' + PROFILE_COLS + ' FROM player_profiles WHERE player_id=$1', [id]),
        pool.query('SELECT faction_key,rank_key,on_duty FROM faction_members WHERE player_id=$1', [id])
      ]);
      const row = p.rows[0], faction = identityRows.rows[0];
      const profile = profilePayload(row);
      const identity = { faction: faction?.faction_key || null, rank: faction?.rank_key || null, onDuty: Boolean(faction?.on_duty),
        uniform: faction?.on_duty && ['police','ems','news'].includes(faction.faction_key) ? faction.faction_key : null };
      const saved = row.game_state;
      if (!saved) return json({ state: null, profile, identity });
      const car = Array.isArray(saved.cars) ? saved.cars[0] : null;
      const selected = profile.ownedVehicles.includes(profile.selectedVehicle) ? profile.selectedVehicle : profile.ownedVehicles[0];
      return json({ state: { ...saved, cash: profile.cash, bank: profile.bank, job: profile.job, home: profile.home,
        license: profile.license, ownedVehicles: profile.ownedVehicles, selectedVehicle: profile.selectedVehicle, fuelPct: profile.fuel,
        look: { ...(saved.look || {}), uniform: identity.uniform },
        cars: selected ? [{ id: selected, x: Number(car?.x) || 0, z: Number(car?.z) || 0, h: Number(car?.h) || 0, fuel: profile.fuel / 100 }] : [] },
        profile, identity });
    }
    if (path === '/api/profile/game-state' && method === 'PATCH') {
      const body = await readBody(request), state = body.state;
      if (!state || typeof state !== 'object' || Array.isArray(state) || JSON.stringify(state).length > 24000)
        return json({ error: 'Oyun yaddaşı düzgün deyil və ya çox böyükdür.' }, 400);
      const ident = await pool.query('SELECT faction_key,on_duty FROM faction_members WHERE player_id=$1', [id]);
      const fm = ident.rows[0], uniform = fm?.on_duty && ['police','ems','news'].includes(fm.faction_key) ? fm.faction_key : null;
      const safeNum = (v, fallback, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(v)) ? Number(v) : fallback));
      const pos = state.pos && typeof state.pos === 'object' ? { x:safeNum(state.pos.x,0,-140,140), z:safeNum(state.pos.z,0,-152,140), h:safeNum(state.pos.h,0,-12.57,12.57) } : null;
      const rawCar = Array.isArray(state.cars) ? state.cars[0] : null;
      const safe = {
        name:String(state.name || '').replace(/[^\p{L}\p{M}\\s'-]/gu,'').trim().slice(0,30),
        surname:String(state.surname || '').replace(/[^\p{L}\p{M}\\s'-]/gu,'').trim().slice(0,30),
        age:Math.trunc(safeNum(state.age,25,18,65)),
        look:{ gender:state.look?.gender === 'female' ? 'female':'male', skin:Math.trunc(safeNum(state.look?.skin,0,0,3)),
          hair:Math.trunc(safeNum(state.look?.hair,0,0,3)), shirt:/^#[0-9a-f]{6}$/i.test(state.look?.shirt || '') ? state.look.shirt:'#1e3a8a',
          pants:/^#[0-9a-f]{6}$/i.test(state.look?.pants || '') ? state.look.pants:'#1f2937', jacket:Boolean(state.look?.jacket),
          uniform, hairStyle:['short','ponytail','bob','long','bun'].includes(state.look?.hairStyle) ? state.look.hairStyle:'short' },
        hour:safeNum(state.hour,9,0,24),
        stats:{ rides:Math.trunc(safeNum(state.stats?.rides,0,0,100000)), parcels:Math.trunc(safeNum(state.stats?.parcels,0,0,100000)), earned:safeNum(state.stats?.earned,0,0,100000000) },
        fin:String(state.fin || '').replace(/[^A-Z0-9]/gi,'').slice(0,12), created:safeNum(state.created,Date.now(),0,Date.now()), pos,
        cars:rawCar ? [{ id:String(rawCar.id || '').slice(0,24), x:safeNum(rawCar.x,0,-140,140), z:safeNum(rawCar.z,0,-152,140), h:safeNum(rawCar.h,0,-12.57,12.57) }] : []
      };
      const fuel = state.fuelPct === undefined ? null : Math.round(safeNum(state.fuelPct,100,0,100));
      await ensureProfile(id);
      const q = await pool.query(`UPDATE player_profiles SET game_state=$2::jsonb,
        fuel=LEAST(fuel,COALESCE($3::int,fuel)),updated_at=NOW() WHERE player_id=$1 RETURNING ${PROFILE_COLS}`,
        [id,JSON.stringify(safe),fuel]);
      return json({ ok:true, savedAt:new Date().toISOString(), profile:profilePayload(q.rows[0]) });
    }
    if (path === '/api/profile/daily-reward' && method === 'GET') {
      await ensureProfile(id);
      const q = await pool.query('SELECT daily_streak,(last_daily_claim_at::date=CURRENT_DATE) AS claimed_today,(last_daily_claim_at::date=CURRENT_DATE-1) AS can_continue FROM player_profiles WHERE player_id=$1', [id]);
      const row = q.rows[0];
      return json({ streak: row.claimed_today || row.can_continue ? Number(row.daily_streak || 0) : 0, claimedToday: Boolean(row.claimed_today), nextReward: 250, weeklyBonus: 1000 });
    }
    if (path === '/api/profile/daily-reward/claim' && method === 'POST') {
      await ensureProfile(id);
      const q = await pool.query(`UPDATE player_profiles SET daily_streak=CASE WHEN last_daily_claim_at::date=CURRENT_DATE-1 THEN (daily_streak % 7)+1 ELSE 1 END,
        cash=cash+250+CASE WHEN last_daily_claim_at::date=CURRENT_DATE-1 AND daily_streak=6 THEN 1000 ELSE 0 END,
        last_daily_claim_at=NOW(),updated_at=NOW() WHERE player_id=$1 AND (last_daily_claim_at IS NULL OR last_daily_claim_at::date<CURRENT_DATE)
        RETURNING cash,bank,daily_streak`, [id]);
      if (!q.rowCount) return json({ error: 'Bugünkü gündəlik mükafatı artıq götürmüsən.', claimedToday: true }, 409);
      const row = q.rows[0]; const streak = Number(row.daily_streak);
      return json({ claimed: true, reward: 250 + (streak === 7 ? 1000 : 0), streak, profile: { cash: Number(row.cash), bank: Number(row.bank) } });
    }
    if (path === '/api/profile/transactions' && method === 'GET') {
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 20) || 20));
      const q = await pool.query('SELECT id,cash_delta,bank_delta,cash_after,bank_after,created_at FROM economy_transactions WHERE player_id=$1 ORDER BY id DESC LIMIT $2', [id, limit]);
      return json({ transactions: q.rows.map((r) => ({ id: Number(r.id), cashDelta: Number(r.cash_delta), bankDelta: Number(r.bank_delta), cashAfter: Number(r.cash_after), bankAfter: Number(r.bank_after), createdAt: r.created_at })) });
    }
    if (path === '/api/profile/bank' && method === 'POST') {
      const body = await readBody(request); const amount = Number(body.amount); const action = String(body.action || '');
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000 || !['deposit','withdraw'].includes(action)) return json({ error: 'Məbləğ 1-1,000,000 ₼ arası tam ədəd olmalıdır.' }, 400);
      await ensureProfile(id);
      const sql = action === 'deposit'
        ? 'UPDATE player_profiles SET cash=cash-$2,bank=bank+$2,updated_at=NOW() WHERE player_id=$1 AND cash >= $2 RETURNING ' + PROFILE_COLS
        : 'UPDATE player_profiles SET cash=cash+$2,bank=bank-$2,updated_at=NOW() WHERE player_id=$1 AND bank >= $2 RETURNING ' + PROFILE_COLS;
      const q = await pool.query(sql, [id, amount]);
      if (!q.rowCount) return json({ error: action === 'deposit' ? 'Nağd pulun kifayət etmir.' : 'Bank balansın kifayət etmir.' }, 409);
      return json({ profile: profilePayload(q.rows[0]) });
    }

    if (path === '/api/profile/progress' && method === 'GET') {
      await ensureProfile(id);
      const [p, a] = await Promise.all([
        pool.query('SELECT cash,bank,job,mission_completed_count,daily_streak,game_state FROM player_profiles WHERE player_id=$1', [id]),
        pool.query('SELECT achievement_key,unlocked_at FROM player_achievements WHERE player_id=$1 ORDER BY unlocked_at', [id])
      ]);
      const row=p.rows[0], state=row.game_state || {};
      return json({ stats:{ cash:Number(row.cash),bank:Number(row.bank),job:row.job,missions:Number(row.mission_completed_count||0),dailyStreak:Number(row.daily_streak||0),
        health:Math.round(Number(state.health??100)),hunger:Math.round(Number(state.hunger??100)),thirst:Math.round(Number(state.thirst??100)),energy:Math.round(Number(state.energy??100)) },
        achievements:a.rows.map(x=>({key:x.achievement_key,unlockedAt:x.unlocked_at})) });
    }
    if (path === '/api/profile/vehicle/buy' && method === 'POST') {
      const body=await readBody(request), model=String(body.model||'modern');
      const vehicles={modern:{name:'Modern Sedan',price:3500},wedge:{name:'Klassik Coupe',price:2800}};
      const spec=vehicles[model]; if(!spec) return json({error:'Avtomobil modeli düzgün deyil.'},400);
      await ensureProfile(id);
      const q=await pool.query(`UPDATE player_profiles SET cash=cash-$2,
        selected_vehicle=CASE WHEN cardinality(owned_vehicles)=0 THEN $3 ELSE selected_vehicle END,
        owned_vehicles=array_append(owned_vehicles,$3),vehicle=COALESCE(vehicle,$4),updated_at=NOW()
        WHERE player_id=$1 AND cash>=$2 AND NOT ($3=ANY(owned_vehicles)) RETURNING ${PROFILE_COLS}`,[id,spec.price,model,spec.name]);
      if(!q.rowCount) {
        const cur=await pool.query('SELECT cash,owned_vehicles FROM player_profiles WHERE player_id=$1',[id]);
        if((cur.rows[0]?.owned_vehicles||[]).includes(model)) return json({error:'Bu avtomobilə artıq sahibsən.'},409);
        return json({error:`${spec.name} üçün ${spec.price} ₼ lazımdır.`},409);
      }
      return json({profile:profilePayload(q.rows[0])});
    }
    if (path === '/api/profile/vehicle/select' && method === 'PATCH') {
      const body=await readBody(request), selected=String(body.selectedVehicle||'');
      if(!['modern','wedge'].includes(selected)) return json({error:'Avtomobil seçimi düzgün deyil.'},400);
      await ensureProfile(id);
      const q=await pool.query(`UPDATE player_profiles SET selected_vehicle=$2,updated_at=NOW()
        WHERE player_id=$1 AND $2=ANY(owned_vehicles) RETURNING ${PROFILE_COLS}`,[id,selected]);
      if(!q.rowCount) return json({error:'Bu avtomobilə sahib deyilsən.'},409);
      return json({profile:profilePayload(q.rows[0])});
    }
    if (path === '/api/profile/home/rent' && method === 'POST') {
      await ensureProfile(id);
      const q=await pool.query(`UPDATE player_profiles SET cash=cash-1200,home='Mərkəz mənzili',updated_at=NOW()
        WHERE player_id=$1 AND cash>=1200 AND home IS NULL RETURNING ${PROFILE_COLS}`,[id]);
      if(!q.rowCount) {
        const cur=await pool.query('SELECT home FROM player_profiles WHERE player_id=$1',[id]);
        return json({error:cur.rows[0]?.home?'Artıq kirayə evin var.':'Kirayə üçün 1,200 ₼ lazımdır.'},409);
      }
      return json({profile:profilePayload(q.rows[0])});
    }
    if (path === '/api/profile/purchase' && method === 'POST') {
      const body=await readBody(request),key=String(body.item||''),item=RP_PURCHASES[key];
      if(!item)return json({error:'Məhsul seçimi düzgün deyil.'},400);
      await ensureProfile(id);
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        const cur=(await client.query('SELECT '+PROFILE_COLS+',game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE',[id])).rows[0];
        const state=cur.game_state||{};
        if(state.downedAt)throw Object.assign(new Error('Huşsuz vəziyyətdə alış etmək olmaz.'),{status:409});
        if(key==='license'&&cur.has_license)throw Object.assign(new Error('Sürücülük vəsiqən artıq var.'),{status:409});
        if(Number(cur.cash)<item.price)throw Object.assign(new Error('Nağd balansın bu alış üçün kifayət etmir.'),{status:409});
        const next=addVitalEffects(state,item.effects);
        const q=await client.query('UPDATE player_profiles SET cash=cash-$2,has_license=has_license OR $3,game_state=$4::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING '+PROFILE_COLS,[id,item.price,key==='license',JSON.stringify(next)]);
        await client.query('COMMIT');
        return json({purchased:true,item:key,price:item.price,effects:item.effects,profile:profilePayload(q.rows[0])});
      }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
    }
    if (path === '/api/profile/sleep' && method === 'POST') {
      await ensureProfile(id);
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        const cur=(await client.query('SELECT game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE',[id])).rows[0];
        const state=cur.game_state||{},now=Date.now();
        if(now-(Number(state.sleptAt)||0)<600000)throw Object.assign(new Error('Yenicə yatmısan. Bir az sonra yenidən yoxla.'),{status:429});
        const v=addVitalEffects(state,{},now);
        const next={...v,energy:100,hunger:Math.max(25,v.hunger-15),thirst:Math.max(25,v.thirst-15),sleptAt:now};
        await client.query('UPDATE player_profiles SET game_state=$2::jsonb,updated_at=NOW() WHERE player_id=$1',[id,JSON.stringify(next)]);
        await client.query('COMMIT');
        return json({vitals:next});
      }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
    }
    if (path === '/api/profile/fuel/refill' && method === 'POST') {
      await ensureProfile(id);
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        const cur=(await client.query('SELECT '+PROFILE_COLS+',game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE',[id])).rows[0];
        const pos=cur.game_state?.pos;
        if(!pos||Math.hypot(Number(pos.x)-GAME_POIS.gas.x,Number(pos.z)-GAME_POIS.gas.z)>GAME_POIS.gas.r)
          throw Object.assign(new Error('Yanacaq doldurmaq üçün yanacaq məntəqəsinin yanında olmalısan.'),{status:400});
        if(!(cur.owned_vehicles||[]).length)throw Object.assign(new Error('Yanacaq doldurmaq üçün şəxsi avtomobilin olmalıdır.'),{status:409});
        const fuel=Number(cur.fuel);
        if(fuel>=100)throw Object.assign(new Error('Yanacaq çəni artıq doludur.'),{status:409});
        const cost=Math.ceil((100-fuel)*3);
        if(Number(cur.cash)<cost)throw Object.assign(new Error(`Yanacaq doldurmaq üçün ${cost} ₼ lazımdır.`),{status:409});
        const state={...(cur.game_state||{}),fuelPct:100};
        const q=await client.query('UPDATE player_profiles SET cash=cash-$2,fuel=100,game_state=$3::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING '+PROFILE_COLS,[id,cost,JSON.stringify(state)]);
        await client.query('COMMIT');
        return json({cost,profile:profilePayload(q.rows[0])});
      }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
    }
    if (path === '/api/profile/down' && method === 'POST') {
      await ensureProfile(id);
      const q=await pool.query('SELECT game_state FROM player_profiles WHERE player_id=$1',[id]);
      const state=q.rows[0]?.game_state||{},downedAt=Number(state.downedAt)||Date.now();
      const next={...state,health:0,downedAt,vitalsAt:Date.now()};
      await pool.query('UPDATE player_profiles SET game_state=$2::jsonb,updated_at=NOW() WHERE player_id=$1',[id,JSON.stringify(next)]);
      return json({wait:20,downedAt});
    }
    if (path === '/api/profile/respawn' && method === 'POST') {
      await ensureProfile(id);
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const cur=(await client.query('SELECT '+PROFILE_COLS+',game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE',[id])).rows[0];
        const state=cur.game_state||{},downedAt=Number(state.downedAt)||0;
        if(!downedAt)throw Object.assign(new Error('Huşsuz deyilsən.'),{status:409});
        const left=Math.max(0,Math.ceil(20-(Date.now()-downedAt)/1000));
        if(left)throw Object.assign(new Error(`Yenidən doğulmaq üçün ${left} saniyə gözlə.`),{status:425});
        const v=addVitalEffects(state,{},Date.now());
        const next={...v,health:55,hunger:Math.max(v.hunger,40),thirst:Math.max(v.thirst,40),energy:Math.max(v.energy,40),downedAt:0};
        const q=await client.query('UPDATE player_profiles SET cash=cash-LEAST(cash,40),game_state=$2::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING '+PROFILE_COLS,[id,JSON.stringify(next)]);
        await client.query('COMMIT');
        return json({fee:40,profile:profilePayload(q.rows[0])});
      } catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    }
    return json({ error: 'Belə profil API ünvanı yoxdur.' }, 404);
  }


  const a = await auth(request); if (a.error) return a.error;
  const id = a.player.id;
  const gameFactions = {
    police:{name:'LSPD · Bakı Polisi',job:'Polis',icon:'🚔',description:'Şəhər patrulu və ictimai təhlükəsizlik.'},
    ems:{name:'EMS / Təcili yardım',job:'Həkim',icon:'🚑',description:'Tibbi yardım və xəstəxana çağırışları.'},
    mechanic:{name:'Mexaniklər',job:'Mexanik',icon:'🔧',description:'Avtomobil texniki xidməti.'},
    taxi:{name:'Taksi xidməti',job:'Taksi',icon:'🚕',description:'Sərnişin daşıma və şəhər xidməti.'},
    courier:{name:'Kuryer xidməti',job:'Kuryer',icon:'📦',description:'Şəhər daxili çatdırılma.'},
    news:{name:'News · Media',job:'Xəbər',icon:'📰',description:'Xəbərlər, reportajlar və media.'}
  };
  const uniformFactions=['police','ems','news'];
  const adminRanks=['Project Management','Curator of the Project','Deputy Curator of the Project','Technical Administrator','Chief Administrator','Deputy Chief Administrator','Senior Administrator','Server Administrator','Junior Administrator','Admin Assistent'];
  const adminPermissions={
    'Project Management':['*'],
    'Curator of the Project':['admin.users.view','admin.roles.assign','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view','admin.server.manage'],
    'Deputy Curator of the Project':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view'],
    'Technical Administrator':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view','admin.server.manage'],
    'Chief Administrator':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view'],
    'Deputy Chief Administrator':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view'],
    'Senior Administrator':['admin.users.view','admin.reports.manage','admin.factions.manage','admin.moderation.mute','admin.moderation.kick','admin.moderation.freeze','admin.announce'],
    'Server Administrator':['admin.users.view','admin.reports.manage','admin.factions.manage','admin.moderation.mute','admin.moderation.kick','admin.moderation.freeze'],
    'Junior Administrator':['admin.users.view','admin.reports.manage','admin.moderation.mute'],
    'Admin Assistent':['admin.users.view','admin.reports.manage']
  };
  const roleLevel=(r)=>adminRanks.indexOf(r)+1;
  const hasPerm=(r,p)=>{const list=adminPermissions[r]||[];return list.includes('*')||list.includes(p)||list.includes(p.split('.').slice(0,2).join('.')+'.*');};
  const canModerate=(actor,target)=>roleLevel(target)<=0||roleLevel(actor)<roleLevel(target);
  const actorRole=async()=>{const q=await pool.query('SELECT role FROM players WHERE id=$1',[a.player.id]);return q.rows[0]?.role||'player';};
  const audit=async(target,action,details={})=>pool.query('INSERT INTO admin_action_logs(actor_id,target_id,action,details,server_id) VALUES($1,$2,$3,$4::jsonb,$5)',[a.player.id,target,action,JSON.stringify(details),SERVER_ID]);
  const missionRoutes={
    'Polis':[[0,-49,'Qız Qalası meydanında patrul et'],[39,0,'Nərimanov prospektini yoxla'],[62,50,'Polis bölməsinə hesabat ver'],[0,-128,'Dənizkənarı Bulvarda patrul et'],[-39,39,'Azadlıq prospektində yol nəzarəti'],[62,50,'Polis bölməsinə qayıt'],[-39,-39,'Nizami küçəsində yol hərəkətinə nəzarət et'],[39,-117,'Avtosalon ətrafını yoxla'],[62,50,'Polis bölməsinə hesabat ver']],
    'Həkim':[[-16,28,'Təcili yardım çağırışını qəbul et'],[0,-49,'Mərkəzi meydanda xəstəyə yardım göstər'],[-16,28,'Xəstəni xəstəxanaya çatdır'],[-16,28,'Çağırışı qəbul et'],[40,-128,'Bulvarda huşunu itirən şəxsə yardım et'],[-16,28,'Xəstəni xəstəxanaya çatdır'],[39,-117,'Avtosalon yaxınlığında çağırışa get'],[-94,-28,'Marketin qarşısında ilk yardım göstər'],[-16,28,'Xəstəxanaya qayıt']],
    'Xəbər':[[94,50,'Kanaldan tapşırıq al'],[0,-49,'Qız Qalası önündə reportaj çək'],[94,50,'Studiyaya materialı çatdır'],[94,50,'Tapşırıq al'],[-40,-128,'Bulvarda canlı yayım hazırla'],[94,50,'Studiyaya qayıt'],[16,-28,'Bankın qarşısından reportaj hazırla'],[62,50,'Polis bölməsindən müsahibə al'],[94,50,'Studiyaya qayıt']]
  };
  if(path==='/api/work' && method==='POST'){
    const body=await readBody(request),job=String(body.job||'');
    const works={fishing:{x:-70,z:-136,pay:14,cooldown:12},mining:{x:-130,z:100,pay:18,cooldown:15},lumber:{x:130,z:100,pay:16,cooldown:14},farming:{x:0,z:125,pay:12,cooldown:10},truck:{pay:40,cooldown:8,stops:[[39,-117],[-39,39],[39,0]]},bus:{pay:25,cooldown:6,stops:[[-39,-39],[0,-49],[-40,-128],[40,-128]]},garbage:{pay:15,cooldown:5,stops:[[0,-128],[39,-117],[39,0],[0,-49]]}};
    const spec=works[job];if(!spec)return json({error:'Belə peşə yoxdur.'},400);
    await ensureProfile(id);
    const q=await pool.query('SELECT cash,skills,game_state FROM player_profiles WHERE player_id=$1',[id]);
    const row=q.rows[0],state=row.game_state||{},pos=state.pos;
    if(!pos||!Number.isFinite(Number(pos.x))||!Number.isFinite(Number(pos.z)))return json({error:'Oyun mövqeyi tapılmadı. Oyuna daxil olub yenidən cəhd et.'},409);
    const skills=row.skills||{},routeIndex=Number(skills.route?.[job]||0),spot=spec.stops?spec.stops[routeIndex%spec.stops.length]:[spec.x,spec.z];
    if(Math.hypot(Number(pos.x)-spot[0],Number(pos.z)-spot[1])>6)return json({error:spec.stops?'Növbəti dayanacağa yaxınlaş.':'İş yerinə yaxınlaş.'},409);
    const now=Date.now(),left=Math.ceil((spec.cooldown*1000-(now-Number(skills.lastAt||0)))/1000);
    if(left>0)return json({error:`${left} saniyə gözlə.`},429);
    const day=new Date(now).toISOString().slice(0,10),earned=skills.day===day?Number(skills.earned||0):0;
    if(earned>=3000)return json({error:'Gündəlik qazanc limitinə çatdın.'},429);
    const xp=Number(skills[job]||0)+10,level=Math.min(10,1+Math.floor(Math.sqrt(xp/50)));
    const pay=Math.min(3000-earned,Math.round(spec.pay*(1+0.1*(level-1))));
    const nextRoute={...(skills.route||{})};if(spec.stops)nextRoute[job]=(routeIndex+1)%spec.stops.length;
    const nextSkills={...skills,...(spec.stops?{route:nextRoute}:{}),[job]:xp,lastAt:now,day,earned:earned+pay};
    const updated=await pool.query('UPDATE player_profiles SET cash=cash+$2,skills=$3::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING '+PROFILE_COLS,[id,pay,JSON.stringify(nextSkills)]);
    return json({pay,level,next:spec.stops?nextRoute[job]+1:null,profile:profilePayload(updated.rows[0])});
  }
  if(path==='/api/jobs/payout' && method==='POST'){
    const body=await readBody(request),kind=String(body.kind||'');
    const rules={taxi:{min:100,max:320,cooldown:20,cap:4000,base:7,rate:.11},route:{min:50,max:120,cooldown:4,cap:3000,base:10,rate:.15},courier:{min:8,max:300,cooldown:8,cap:3000,base:12,rate:.17}};
    const rule=rules[kind],from=body.from,to=body.to;
    if(!rule||!from||!to)return json({error:'İş növü və marşrut düzgün deyil.'},400);
    const fx=Number(from.x),fz=Number(from.z),tx=Number(to.x),tz=Number(to.z),distance=Math.hypot(fx-tx,fz-tz);
    if(![fx,fz,tx,tz,distance].every(Number.isFinite)||distance<rule.min||distance>rule.max)return json({error:'Marşrut məsafəsi düzgün deyil.'},400);
    await ensureProfile(id);
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const cur=(await client.query('SELECT '+PROFILE_COLS+',game_state,has_license,job_earned_day,job_earned_today,last_job_payout_at FROM player_profiles WHERE player_id=$1 FOR UPDATE',[id])).rows[0];
      const pos=cur.game_state?.pos;
      if(!pos||Math.hypot(Number(pos.x)-tx,Number(pos.z)-tz)>16)throw Object.assign(new Error('Gəlir almaq üçün təyinat nöqtəsində olmalısan.'),{status:409});
      if(kind!=='courier'&&!cur.has_license)throw Object.assign(new Error('Bu iş üçün sürücülük vəsiqəsi lazımdır.'),{status:403});
      const last=cur.last_job_payout_at?new Date(cur.last_job_payout_at).getTime():0,left=Math.ceil(rule.cooldown-(Date.now()-last)/1000);
      if(left>0)throw Object.assign(new Error(`${left} saniyə gözlə.`),{status:429});
      const today=new Date().toISOString().slice(0,10),earned=String(cur.job_earned_day||'').slice(0,10)===today?Number(cur.job_earned_today||0):0;
      const fare=Math.round(rule.base+distance*rule.rate);
      if(earned+fare>rule.cap)throw Object.assign(new Error('Gündəlik qazanc limitinə çatdın.'),{status:429});
      const q=await client.query('UPDATE player_profiles SET cash=cash+$2,job_earned_day=CURRENT_DATE,job_earned_today=$3,last_job_payout_at=NOW(),updated_at=NOW() WHERE player_id=$1 RETURNING '+PROFILE_COLS,[id,fare,earned+fare]);
      await client.query('COMMIT');
      return json({fare,profile:profilePayload(q.rows[0])});
    }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  if(path==='/api/missions/current' && method==='GET'){
    const q=await pool.query('SELECT job,mission_step FROM player_profiles WHERE player_id=$1',[id]);
    const row=q.rows[0],route=missionRoutes[row?.job];if(!route)return json({mission:null,message:'Bu peşə üçün hazırda missiya yoxdur.'});
    const index=Number(row.mission_step||0)%route.length,[x,z,title]=route[index];
    return json({mission:{index:index+1,total:route.length,title,x,z,radius:10},job:row.job});
  }
  if(path==='/api/missions/complete' && method==='POST'){
    const q=await pool.query('SELECT job,mission_step,game_state FROM player_profiles WHERE player_id=$1',[id]);
    const row=q.rows[0],route=missionRoutes[row?.job];if(!route)return json({error:'Bu peşə üçün missiya yoxdur.'},409);
    const state=row.game_state||{},pos=state.pos;if(!pos)return json({error:'Oyun mövqeyi tapılmadı.'},409);
    const index=Number(row.mission_step||0)%route.length,[x,z,title]=route[index];
    if(Math.hypot(Number(pos.x)-x,Number(pos.z)-z)>10)return json({error:'Missiya nöqtəsinə yaxınlaş.'},409);
    const last=Number(state.missionLastAt||0),left=Math.ceil((35000-(Date.now()-last))/1000);if(left>0)return json({error:`${left} saniyə gözlə.`},429);
    const payout=100+(index%3===2?150:0),next=(Number(row.mission_step||0)+1)%route.length;
    const saved={...state,missionLastAt:Date.now()};
    const updated=await pool.query('UPDATE player_profiles SET cash=cash+$2,mission_step=$3,mission_completed_count=mission_completed_count+1,game_state=$4::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING '+PROFILE_COLS,[id,payout,next,JSON.stringify(saved)]);
    return json({ok:true,payout,nextStep:next+1,profile:profilePayload(updated.rows[0])});
  }
  if(path==='/api/factions' && method==='GET'){
    const [m,ap]=await Promise.all([pool.query('SELECT faction_key,rank_key,joined_at,on_duty FROM faction_members WHERE player_id=$1',[id]),pool.query('SELECT faction_key,status,created_at FROM faction_applications WHERE player_id=$1 ORDER BY created_at DESC LIMIT 1',[id])]);
    return json({factions:Object.entries(gameFactions).map(([key,v])=>({key,...v,uniform:uniformFactions.includes(key)})),membership:m.rows[0]||null,application:ap.rows[0]||null});
  }
  if(path==='/api/factions/apply' && method==='POST'){
    const body=await readBody(request),key=String(body.faction||''),f=gameFactions[key];if(!f)return json({error:'Fraksiya seçimi düzgün deyil.'},400);
    const note=String(body.note||'').replace(/[<>]/g,'').trim().slice(0,240);
    const client=await pool.connect();try{await client.query('BEGIN');await client.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);await client.query('SELECT 1 FROM player_profiles WHERE player_id=$1 FOR UPDATE',[id]);
      if((await client.query('SELECT 1 FROM faction_members WHERE player_id=$1',[id])).rowCount)return await (async()=>{throw Object.assign(new Error('Artıq bir fraksiyanın üzvüsən.'),{status:409})})();
      if((await client.query("SELECT 1 FROM faction_applications WHERE player_id=$1 AND status='pending'",[id])).rowCount)throw Object.assign(new Error('Artıq baxılmamış müraciətin var.'),{status:409});
      if(['taxi','courier','mechanic'].includes(key)){await client.query('INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3)',[id,key,'worker']);await client.query('UPDATE player_profiles SET job=$2,task_progress=0,mission_step=0 WHERE player_id=$1',[id,f.job]);await client.query('COMMIT');return json({ok:true,joined:true,message:'Xidmətə qəbul olundun.'},201);}
      await client.query('INSERT INTO faction_applications(player_id,faction_key,note) VALUES($1,$2,$3)',[id,key,note]);await client.query('COMMIT');return json({ok:true,joined:false,message:'Müraciətin rəhbərliyə göndərildi.'},201);
    }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  if(path==='/api/factions/leave' && method==='POST'){
    const q=await pool.query('DELETE FROM faction_members WHERE player_id=$1 RETURNING faction_key',[id]);if(!q.rowCount)return json({error:'Heç bir fraksiyanın üzvü deyilsən.'},409);
    await pool.query("UPDATE player_profiles SET job='İşsiz',task_progress=0,mission_step=0 WHERE player_id=$1",[id]);return json({ok:true});
  }
  if(path==='/api/factions/vehicle' && method==='POST'){
    const body=await readBody(request),model=String(body.model||'');
    if(!['police_lambo','police_shelby','police_gtr'].includes(model))return json({error:'Polis avtomobili seçimi düzgün deyil.'},400);
    const m=(await pool.query('SELECT faction_key,on_duty FROM faction_members WHERE player_id=$1',[id])).rows[0];
    if(!m||m.faction_key!=='police'||!m.on_duty)return json({error:'Polis avtomobili yalnız növbədə olan LSPD əməkdaşlarına verilir.'},403);
    const pos=(await pool.query('SELECT game_state FROM player_profiles WHERE player_id=$1',[id])).rows[0]?.game_state?.pos;
    if(!pos||Math.hypot(Number(pos.x)-GAME_POIS.police.x,Number(pos.z)-GAME_POIS.police.z)>GAME_POIS.police.r)
      return json({error:'Patrul avtomobilini yalnız polis bazasında çağıra bilərsən.'},400);
    return json({ok:true,model});
  }
  if(path==='/api/factions/duty' && method==='POST'){
    const body=await readBody(request),on=Boolean(body.on),m=(await pool.query('SELECT faction_key FROM faction_members WHERE player_id=$1',[id])).rows[0];
    if(!m||!uniformFactions.includes(m.faction_key))return json({error:'Növbə yalnız Polis, EMS və News üzvləri üçündür.'},409);
    if(on){const p=(await pool.query('SELECT game_state FROM player_profiles WHERE player_id=$1',[id])).rows[0]?.game_state?.pos;const bases={police:[62,50],ems:[-16,28],news:[94,50]},b=bases[m.faction_key];if(!p||Math.hypot(Number(p.x)-b[0],Number(p.z)-b[1])>10)return json({error:'Növbəyə başlamaq üçün fraksiyanın bazasında olmalısan.'},400);}
    await pool.query('UPDATE faction_members SET on_duty=$2 WHERE player_id=$1',[id,on]);
    return json({ok:true,onDuty:on,uniform:on?m.faction_key:null,faction:m.faction_key});
  }
  if(path==='/api/factions/applications' && method==='GET'){
    const role=await actorRole(),perm=hasPerm(role,'admin.factions.manage');
    const lead=(await pool.query("SELECT faction_key FROM faction_members WHERE player_id=$1 AND rank_key IN ('leader','deputy_leader')",[id])).rows[0];
    if(!perm&&!lead)return json({error:'Fraksiya müraciətlərinə baxmaq səlahiyyətin yoxdur.'},403);
    const q=await pool.query(`SELECT a.id,p.username,a.faction_key,a.note,a.created_at FROM faction_applications a JOIN players p ON p.id=a.player_id WHERE a.status='pending' AND ($1::text IS NULL OR a.faction_key=$1) ORDER BY a.created_at`,[perm?null:lead.faction_key]);
    return json({applications:q.rows});
  }
  const reviewMatch=path.match(/^\/api\/factions\/applications\/(\d+)\/review$/);
  if(reviewMatch&&method==='POST'){
    const reviewId=Number(reviewMatch[1]),body=await readBody(request),decision=String(body.decision||''),role=await actorRole(),perm=hasPerm(role,'admin.factions.manage');
    const lead=(await pool.query("SELECT faction_key FROM faction_members WHERE player_id=$1 AND rank_key IN ('leader','deputy_leader')",[id])).rows[0];
    if(!perm&&!lead)return json({error:'Bu əməliyyat üçün səlahiyyətin yoxdur.'},403);
    if(!['approve','reject'].includes(decision))return json({error:'Sorğu düzgün deyil.'},400);
    const client=await pool.connect();let applicant;
    try{await client.query('BEGIN');const q=await client.query("SELECT * FROM faction_applications WHERE id=$1 AND status='pending' FOR UPDATE",[reviewId]);if(!q.rowCount)throw Object.assign(new Error('Gözləyən müraciət tapılmadı.'),{status:404});const app=q.rows[0];
      if(lead&&!perm&&lead.faction_key!==app.faction_key)throw Object.assign(new Error('Bu fraksiyanın müraciətini idarə edə bilməzsən.'),{status:403});
      if(String(app.player_id)===id)throw Object.assign(new Error('Öz müraciətini təsdiq edə bilməzsən.'),{status:403});
      if(decision==='approve'){if((await client.query('SELECT 1 FROM faction_members WHERE player_id=$1',[app.player_id])).rowCount)throw Object.assign(new Error('Oyunçu artıq başqa fraksiyadadır.'),{status:409});await client.query('INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3)',[app.player_id,app.faction_key,'recruit']);await client.query('UPDATE player_profiles SET job=$2,task_progress=0,mission_step=0 WHERE player_id=$1',[app.player_id,gameFactions[app.faction_key].job]);}
      await client.query('UPDATE faction_applications SET status=$2,reviewed_at=NOW(),reviewed_by=$3 WHERE id=$1',[reviewId,decision==='approve'?'approved':'rejected',id]);applicant=app.player_id;await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
    return json({ok:true,decision,applicantId:String(applicant)});
  }
  if(path.startsWith('/api/admin/')){
    const role=await actorRole(),requirePerm=(p)=>hasPerm(role,p);
    if(path==='/api/admin/me'&&method==='GET')return json({role,isAdmin:roleLevel(role)>0,permissions:adminPermissions[role]||[],ranks:adminRanks,organizationRoles:['LSPD Leader of the Organization','EMS Leader of the Organization','News Leader of the Organization','LSPD Deputy Leader of the Organization','EMS Deputy Leader of the Organization','News Deputy Leader of the Organization']});
    if(path==='/api/admin/dashboard'&&method==='GET'){
      if(!requirePerm('admin.users.view'))return json({error:'Səlahiyyət yoxdur.'},403);
      const [u,r,ad]=await Promise.all([pool.query('SELECT COUNT(*)::int total FROM players'),pool.query("SELECT COUNT(*)::int open FROM player_reports WHERE status='open'"),pool.query("SELECT COUNT(*)::int total FROM players WHERE role<>'player'")]);
      return json({server:SERVER_ID,online:null,totalUsers:u.rows[0].total,openReports:r.rows[0].open,admins:ad.rows[0].total,onlineCountAvailable:false});
    }
    if(path==='/api/admin/users'&&method==='GET'){
      if(!requirePerm('admin.users.view'))return json({error:'Səlahiyyət yoxdur.'},403);
      const q=await pool.query('SELECT p.id,p.username,p.role,p.created_at,p.banned_until,p.muted_until,f.faction_key,f.rank_key FROM players p LEFT JOIN faction_members f ON f.player_id=p.id ORDER BY p.id DESC LIMIT 100');return json({users:q.rows});
    }
    if(path==='/api/admin/reports'&&method==='GET'){
      if(!requirePerm('admin.reports.manage'))return json({error:'Səlahiyyət yoxdur.'},403);
      const q=await pool.query(`SELECT r.id,r.reason,r.status,r.created_at,a.username reporter,b.username reported FROM player_reports r LEFT JOIN players a ON a.id=r.reporter_id LEFT JOIN players b ON b.id=r.reported_id ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'reviewed' THEN 1 ELSE 2 END,r.created_at DESC LIMIT 100`);return json({reports:q.rows});
    }
    const reportMatch=path.match(/^\/api\/admin\/reports\/(\d+)$/);
    if(reportMatch&&method==='PATCH'){
      if(!requirePerm('admin.reports.manage'))return json({error:'Səlahiyyət yoxdur.'},403);
      const body=await readBody(request),status=String(body.status||''),rid=Number(reportMatch[1]);if(!['open','reviewed','closed'].includes(status))return json({error:'Status düzgün deyil.'},400);
      const q=await pool.query('UPDATE player_reports SET status=$2 WHERE id=$1 RETURNING id,status,reported_id',[rid,status]);if(!q.rowCount)return json({error:'Şikayət tapılmadı.'},404);await audit(q.rows[0].reported_id,'report_status',{reportId:rid,status});return json({report:q.rows[0]});
    }
    if(path==='/api/admin/roles/assign'&&method==='POST'){
      if(!requirePerm('admin.roles.assign')&&!requirePerm('admin.roles.assign.lower'))return json({error:'Rütbə vermək səlahiyyətin yoxdur.'},403);
      const body=await readBody(request),name=String(body.username||'').trim(),newRole=String(body.role||'player'),pm=role==='Project Management';
      if(!name||(!adminRanks.includes(newRole)&&newRole!=='player'))return json({error:'İstifadəçi və ya rütbə düzgün deyil.'},400);
      if(newRole!=='player'&&!pm&&roleLevel(newRole)<=roleLevel(role))return json({error:'Yalnız özündən aşağı admin rütbəsi verə bilərsən.'},403);
      if(newRole==='Project Management'&&(!pm||name.toLowerCase()!==a.player.username.toLowerCase()))return json({error:'Project Management rütbəsi ötürülə bilməz.'},403);
      const target=(await pool.query('SELECT id,role FROM players WHERE lower(username)=lower($1)',[name])).rows[0];if(!target)return json({error:'Oyunçu tapılmadı.'},404);
      if(!pm&&!canModerate(role,target.role))return json({error:'Özünə bərabər və ya daha yüksək rütbəni dəyişə bilməzsən.'},403);
      const q=await pool.query('UPDATE players SET role=$2 WHERE id=$1 RETURNING id,username,role',[target.id,newRole]);await audit(target.id,'role_assign',{role:newRole});return json({user:q.rows[0]});
    }
    if(path==='/api/admin/org-roles/assign'&&method==='POST'){
      if(!requirePerm('admin.roles.assign')&&!requirePerm('admin.roles.assign.lower'))return json({error:'Təşkilat rütbəsi vermək səlahiyyətin yoxdur.'},403);
      const body=await readBody(request),name=String(body.username||'').trim(),faction=String(body.faction||''),rank=String(body.rank||'');
      if(!['police','ems','news'].includes(faction)||!['leader','deputy_leader','member'].includes(rank)||!name)return json({error:'Təşkilat və rütbə düzgün deyil.'},400);
      const target=(await pool.query('SELECT id,role FROM players WHERE lower(username)=lower($1)',[name])).rows[0];if(!target)return json({error:'Oyunçu tapılmadı.'},404);
      if(!canModerate(role,target.role))return json({error:'Bu oyunçuya rütbə vermək səlahiyyətin yoxdur.'},403);
      await pool.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT DO NOTHING',[target.id]);
      await pool.query(`INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3) ON CONFLICT(player_id) DO UPDATE SET faction_key=EXCLUDED.faction_key,rank_key=EXCLUDED.rank_key,on_duty=CASE WHEN faction_members.faction_key=EXCLUDED.faction_key THEN faction_members.on_duty ELSE FALSE END`,[target.id,faction,rank]);
      await pool.query('UPDATE player_profiles SET job=$2 WHERE player_id=$1',[target.id,gameFactions[faction].job]);await audit(target.id,'org_role_assign',{faction,rank});return json({ok:true,username:name,faction,rank});
    }
    if(path==='/api/admin/audit'&&method==='GET'){
      if(!requirePerm('admin.audit.view'))return json({error:'Səlahiyyət yoxdur.'},403);
      const q=await pool.query('SELECT l.id,a.username actor,t.username target,l.action,l.details,l.server_id,l.created_at FROM admin_action_logs l LEFT JOIN players a ON a.id=l.actor_id LEFT JOIN players t ON t.id=l.target_id ORDER BY l.id DESC LIMIT 100');return json({logs:q.rows});
    }
    if(path==='/api/admin/moderate'&&method==='POST'){
      const body=await readBody(request),action=String(body.action||''),permission={mute:'admin.moderation.mute',kick:'admin.moderation.kick',freeze:'admin.moderation.freeze',unfreeze:'admin.moderation.freeze',ban:'admin.moderation.ban',unban:'admin.moderation.ban',announce:'admin.announce'}[action];
      if(!permission||!requirePerm(permission)||roleLevel(role)<=0)return json({error:'Bu əməliyyat üçün səlahiyyətin yoxdur.'},403);
      if(action==='announce'){
        const message=String(body.message||'').replace(/[<>]/g,'').trim().slice(0,180);
        if(!message)return json({error:'Elan mətni boş ola bilməz.'},400);
        await audit(null,'announce',{message});return json({ok:true,message:'Elan realtime serverə göndərilməyə hazırdır.'});
      }
      const name=String(body.username||'').trim(),target=(await pool.query('SELECT id,username,role FROM players WHERE lower(username)=lower($1)',[name])).rows[0];
      if(!target)return json({error:'Oyunçu tapılmadı.'},404);if(String(target.id)===id)return json({error:'Öz hesabına bu əmri tətbiq edə bilməzsən.'},400);
      if(!canModerate(role,target.role))return json({error:'Bu rütbədəki adminə müdaxilə etmək səlahiyyətin yoxdur.'},403);
      if(['kick','freeze','unfreeze'].includes(action)){await audit(target.id,action,{});return json({ok:true,message:`${target.username} üçün ${action} əmri realtime serverə göndərilməyə hazırdır.`});}
      if(action==='mute'){const mins=Math.max(1,Math.min(1440,Math.trunc(Number(body.minutes)||10)));await pool.query('UPDATE players SET muted_until=NOW()+make_interval(mins=>$2) WHERE id=$1',[target.id,mins]);await audit(target.id,'mute',{minutes:mins});return json({ok:true,message:`${target.username} ${mins} dəqiqəlik susduruldu.`});}
      if(action==='ban'){const days=Math.max(1,Math.min(30,Math.trunc(Number(body.days)||1))),reason=String(body.reason||'').replace(/[<>]/g,'').slice(0,180);await pool.query('UPDATE players SET banned_until=NOW()+make_interval(days=>$2),ban_reason=$3 WHERE id=$1',[target.id,days,reason||null]);await audit(target.id,'ban',{days,reason});const banPlayer=(await pool.query('SELECT id,username,banned_until,ban_reason FROM players WHERE id=$1',[target.id])).rows[0];return json({ok:true,message:`${target.username} ${days} günlük bloklandı.`,ban:await banDetails(banPlayer)});}
      if(action==='unban'){await pool.query('UPDATE players SET banned_until=NULL,ban_reason=NULL WHERE id=$1',[target.id]);await audit(target.id,'unban',{});return json({ok:true,message:`${target.username} blokdan çıxarıldı.`});}
      return json({error:'Bu əməliyyat realtime bağlantı tələb edir.'},400);
    }
    return json({error:'Belə admin API ünvanı yoxdur.'},404);
  }
  if (path === '/api/friends' || path.startsWith('/api/friends/')) {
    const a=await auth(request); if(a.error) return a.error;
    const id=a.player.id;
    if(path==='/api/friends' && method==='GET') {
      const [friends,incoming]=await Promise.all([
        pool.query(`SELECT p.username FROM player_friends f JOIN players p ON p.id=CASE WHEN f.requester_id=$1 THEN f.addressee_id ELSE f.requester_id END
          WHERE (f.requester_id=$1 OR f.addressee_id=$1) AND f.status='accepted' ORDER BY p.username`,[id]),
        pool.query("SELECT p.username FROM player_friends f JOIN players p ON p.id=f.requester_id WHERE f.addressee_id=$1 AND f.status='pending' ORDER BY f.created_at DESC",[id])
      ]);
      return json({friends:friends.rows.map(x=>x.username),incoming:incoming.rows.map(x=>x.username)});
    }
    if(path==='/api/friends/request' && method==='POST') {
      const body=await readBody(request), username=String(body.username||'').trim();
      if(!/^[A-Za-z0-9_]{3,24}$/.test(username)||username.toLowerCase()===String(a.player.username).toLowerCase()) return json({error:'Düzgün dost istifadəçi adı yazın.'},400);
      const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[username]);
      if(!target.rowCount) return json({error:'Bu oyunçu tapılmadı.'},404);
      const tid=String(target.rows[0].id);
      const exists=await pool.query('SELECT status FROM player_friends WHERE (requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1)',[id,tid]);
      if(exists.rowCount) return json({error:exists.rows[0].status==='accepted'?'Bu oyunçu artıq dostundur.':'Dostluq sorğusu artıq mövcuddur.'},409);
      await pool.query('INSERT INTO player_friends(requester_id,addressee_id) VALUES($1,$2)',[id,tid]);
      return json({ok:true,message:'Dostluq sorğusu göndərildi.'},201);
    }
    if(path==='/api/friends/accept' && method==='POST') {
      const body=await readBody(request), username=String(body.username||'').trim();
      const q=await pool.query(`UPDATE player_friends f SET status='accepted' FROM players p
        WHERE f.requester_id=p.id AND f.addressee_id=$1 AND lower(p.username)=lower($2) AND f.status='pending' RETURNING f.requester_id`,[id,username]);
      if(!q.rowCount) return json({error:'Gözləyən dostluq sorğusu tapılmadı.'},404);
      return json({ok:true,message:'Artıq dostsunuz.'});
    }
    return json({error:'Belə dost API ünvanı yoxdur.'},404);
  }
  return json({ error: 'Belə API ünvanı yoxdur.' }, 404);
}

export default async function handler(request) {
  const origin = request.headers.get('origin') || '';
  const cors = corsHeaders(origin);
  if (cors === null) return json({ error: 'Bu saytdan sorğuya icazə verilmir.' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors || {} });
  try {
    const response = await route(request);
    if (!cors) return response;
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    return new Response(response.body, { status: response.status, headers });
  } catch (error) {
    console.error('Game API error:', error?.message || error);
    return json({ error: error.status ? error.message : 'Daxili server xətası.' }, error.status || 500);
  }
}
