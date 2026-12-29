import pg from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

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
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://azerplife.cc.cd,https://www.azerplife.cc.cd,https://forum.azerplife.cc.cd,capacitor://localhost')
  .split(',').map((x) => x.trim()).filter(Boolean);
const TURNSTILE_HOSTNAMES = (process.env.TURNSTILE_HOSTNAMES || 'azerplife.cc.cd,www.azerplife.cc.cd,forum.azerplife.cc.cd')
  .split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const hits = new Map();
const DUMMY_HASH = bcrypt.hashSync('az-life-rp-dummy-password', 12);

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
async function auth(request) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  let payload;
  try { payload = jwt.verify(token, JWT_SECRET, { issuer: 'az-life-rp', algorithms: ['HS256'] }); }
  catch { return { error: json({ error: 'Sessiya etibarsızdır. Yenidən daxil olun.' }, 401) }; }
  if (payload.serverId !== SERVER_ID) return { error: json({ error: 'Server seçimi yanlışdır.' }, 401) };
  const q = await pool.query('SELECT id,username,role,banned_until,ban_reason FROM players WHERE id=$1', [payload.sub]);
  if (!q.rowCount) return { error: json({ error: 'Hesab tapılmadı.' }, 401) };
  const player = q.rows[0];
  if (player.banned_until && new Date(player.banned_until) > new Date()) return { error: json({ error: player.ban_reason ? 'Hesabın bloklanıb: ' + player.ban_reason : 'Hesabın müvəqqəti bloklanıb.' }, 403) };
  return { player };
}
async function verifyTurnstile(request, body, action) {
  const origin = request.headers.get('origin') || '';
  if (!origin) return null; // Native clients do not send Origin.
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
    const username = String(body.username || '').trim(); const password = String(body.password || '');
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return json({ error: 'İstifadəçi adı 3-24 simvol olmalı, yalnız hərf, rəqəm və _ qəbul edilir.' }, 400);
    if (password.length < 8 || password.length > 72) return json({ error: 'Şifrə 8-72 simvol olmalıdır.' }, 400);
    if (!limited('pair:' + username.toLowerCase(), 15, 900000)) return json({ error: 'Çox sayda cəhd edildi. Bir az sonra yenidən yoxlayın.' }, 429);
    try {
      const hash = await bcrypt.hash(password, 12);
      const q = await pool.query('INSERT INTO players(username,password_hash) VALUES($1,$2) RETURNING id,username', [username, hash]);
      const player = q.rows[0];
      await ensureProfile(player.id);
      return json({ token: signToken(player), player: { id: String(player.id), username: player.username } }, 201);
    } catch (e) { if (e.code === '23505') return json({ error: 'Bu istifadəçi adı artıq mövcuddur.' }, 409); throw e; }
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const body = await readBody(request);
    const captcha = await verifyTurnstile(request, body, 'login'); if (captcha) return captcha;
    const username = String(body.username || '').trim(); const password = String(body.password || '');
    if (!username || password.length > 72) return json({ error: 'İstifadəçi adı və ya şifrə yanlışdır.' }, 401);
    if (!limited('login:' + username.toLowerCase(), 15, 900000)) return json({ error: 'Çox sayda cəhd edildi. 15 dəqiqə sonra yenidən yoxlayın.' }, 429);
    const q = await pool.query('SELECT id,username,password_hash,banned_until,ban_reason FROM players WHERE lower(username)=lower($1) ORDER BY id ASC LIMIT 1', [username]);
    const player = q.rows[0];
    const ok = await bcrypt.compare(password, player?.password_hash || DUMMY_HASH);
    if (!player || !ok) return json({ error: 'İstifadəçi adı və ya şifrə yanlışdır.' }, 401);
    if (player.banned_until && new Date(player.banned_until) > new Date()) return json({ error: player.ban_reason ? 'Hesabın bloklanıb: ' + player.ban_reason : 'Hesabın müvəqqəti bloklanıb.' }, 403);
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
      return json({ profile: profilePayload(p.rows[0]), identity: { faction: f?.faction_key || null, rank: f?.rank_key || null, onDuty: Boolean(f?.on_duty), uniform: f?.on_duty && ['police','ems','news'].includes(f.faction_key) ? f.faction_key : null } });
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
        name:String(state.name || '').replace(/[^\\p{L}\\p{M}\\s'-]/gu,'').trim().slice(0,30),
        surname:String(state.surname || '').replace(/[^\\p{L}\\p{M}\\s'-]/gu,'').trim().slice(0,30),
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
    return json({ error: 'Belə profil API ünvanı yoxdur.' }, 404);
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
