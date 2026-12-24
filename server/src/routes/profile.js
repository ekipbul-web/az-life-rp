import { pool, withTx, HttpError } from '../db.js';
import { requireAuth, wrap, rateLimit } from '../auth.js';
import {
  clamp, num, sanitizeLook, sanitizePersonName, RP_PURCHASES, VEHICLES, RESPAWN_FEE, refillCost, jobFare, JOB_RULES,
  MISSION_RADIUS, MISSION_COOLDOWN_SECONDS, missionPayout, missionForStep, FACTION_JOBS, FACTION_BASE, UNIFORM_FACTIONS
} from '../game-rules.js';
import { reconcileVitals, decayVitals, respawnWaitLeft } from '../game-rules.js';
import { changeVitals } from '../vitals.js';

const PROFILE_COLS = 'cash,bank,job,task_progress,home,vehicle,selected_vehicle,owned_vehicles,mission_completed_count,fuel,has_license,hair,outfit';
const JOB_TO_FACTION = Object.fromEntries(Object.entries(FACTION_JOBS).map(([f, j]) => [j, f]));

export function profilePayload(row) {
  return {
    cash: Number(row.cash), bank: Number(row.bank), job: row.job, taskProgress: row.task_progress, home: row.home,
    vehicle: row.vehicle, selectedVehicle: row.selected_vehicle || 'modern', ownedVehicles: row.owned_vehicles || [],
    missionCount: Number(row.mission_completed_count || 0), fuel: Number(row.fuel), license: Boolean(row.has_license),
    hair: row.hair, outfit: row.outfit
  };
}
async function ensureProfile(playerId, db = pool) {
  await db.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING', [playerId]);
}
async function loadProfile(playerId, db = pool) {
  await ensureProfile(playerId, db);
  const r = await db.query(`SELECT ${PROFILE_COLS} FROM player_profiles WHERE player_id=$1`, [playerId]);
  return r.rows[0];
}
async function loadIdentity(playerId) {
  const r = await pool.query('SELECT faction_key,rank_key,on_duty FROM faction_members WHERE player_id=$1', [playerId]);
  const m = r.rows[0];
  const faction = m?.faction_key || null;
  const onDuty = Boolean(m?.on_duty);
  return { faction, rank: m?.rank_key || null, onDuty, uniform: onDuty && UNIFORM_FACTIONS.includes(faction) ? faction : null };
}

export function registerProfileRoutes(app, { live }) {
  const apiLimiter = rateLimit({ windowMs: 60_000, max: 180, key: (req) => req.headers.authorization?.slice(-24) || req.ip });
  app.use('/api/profile', apiLimiter);
  app.use('/api/jobs', apiLimiter);
  app.use('/api/missions', apiLimiter);

  app.get('/api/profile', requireAuth, wrap(async (req, res) => {
    res.json({ profile: profilePayload(await loadProfile(req.player.sub)), identity: await loadIdentity(req.player.sub) });
  }));

  // ---------- gündəlik mükafat ----------
  app.get('/api/profile/daily-reward', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    const r = await pool.query('SELECT daily_streak,(last_daily_claim_at::date=CURRENT_DATE) AS claimed_today,(last_daily_claim_at::date=CURRENT_DATE-1) AS can_continue FROM player_profiles WHERE player_id=$1', [req.player.sub]);
    const row = r.rows[0];
    // Seriya qırılıbsa (dünən götürülməyibsə) göstərilən seriya 0-dır.
    const streak = row.claimed_today || row.can_continue ? Number(row.daily_streak || 0) : 0;
    res.json({ streak, claimedToday: Boolean(row.claimed_today), nextReward: 250, weeklyBonus: 1000 });
  }));
  app.post('/api/profile/daily-reward/claim', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    // 7 günlük dövr: 7-ci gündən sonra seriya yenidən 1-dən başlayır və bonus hər dövrdə bir dəfə verilir.
    const r = await pool.query(`UPDATE player_profiles SET
        daily_streak = CASE WHEN last_daily_claim_at::date=CURRENT_DATE-1 THEN (daily_streak % 7)+1 ELSE 1 END,
        cash = cash + 250 + CASE WHEN last_daily_claim_at::date=CURRENT_DATE-1 AND daily_streak=6 THEN 1000 ELSE 0 END,
        last_daily_claim_at = NOW(), updated_at = NOW()
      WHERE player_id=$1 AND (last_daily_claim_at IS NULL OR last_daily_claim_at::date<CURRENT_DATE)
      RETURNING cash,bank,daily_streak`, [req.player.sub]);
    if (!r.rowCount) throw new HttpError(409, 'Bugünkü gündəlik mükafatı artıq götürmüsən.', { claimedToday: true });
    const row = r.rows[0]; const streak = Number(row.daily_streak);
    res.json({ claimed: true, reward: 250 + (streak === 7 ? 1000 : 0), streak, profile: { cash: Number(row.cash), bank: Number(row.bank) } });
  }));

  // ---------- oyun vəziyyəti ----------
  app.get('/api/profile/game-state', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`SELECT game_state,${PROFILE_COLS} FROM player_profiles WHERE player_id=$1`, [req.player.sub]);
    const row = r.rows[0];
    const identity = await loadIdentity(req.player.sub);
    const profile = profilePayload(row);
    const state = row.game_state;
    if (!state) return res.json({ state: null, profile, identity });
    // Pul, vəsiqə, ev, üniforma və avtomobil mülkiyyəti HƏMİŞƏ serverdən gəlir; client yalnız mövqe/ehtiyac kimi məlumatı saxlaya bilər.
    const saved = Array.isArray(state.cars) ? state.cars[0] : null;
    const selected = profile.ownedVehicles.includes(profile.selectedVehicle) ? profile.selectedVehicle : profile.ownedVehicles[0];
    const cars = selected ? [{ id: selected, x: num(saved?.x, NaN), z: num(saved?.z, NaN), h: num(saved?.h, 0), fuel: profile.fuel / 100 }] : [];
    res.json({
      state: {
        ...state, cash: profile.cash, bank: profile.bank, job: profile.job, home: profile.home, license: profile.license,
        ownedVehicles: profile.ownedVehicles, selectedVehicle: profile.selectedVehicle, fuelPct: profile.fuel,
        look: sanitizeLook(state.look, { uniform: identity.uniform }), cars
      },
      profile, identity
    });
  }));
  app.patch('/api/profile/game-state', requireAuth, wrap(async (req, res) => {
    const state = req.body?.state;
    if (!state || typeof state !== 'object' || Array.isArray(state) || JSON.stringify(state).length > 24_000) throw new HttpError(400, 'Oyun yaddaşı düzgün deyil və ya çox böyükdür.');
    const identity = await loadIdentity(req.player.sub);
    const stats = state.stats && typeof state.stats === 'object' ? state.stats : {};
    const pos = state.pos && typeof state.pos === 'object' ? { x: clamp(num(state.pos.x), -500, 500), z: clamp(num(state.pos.z), -500, 500), h: clamp(num(state.pos.h), -Math.PI * 4, Math.PI * 4) } : null;
    const car = Array.isArray(state.cars) && state.cars[0] ? state.cars[0] : null;
    const safe = {
      name: sanitizePersonName(state.name), surname: sanitizePersonName(state.surname),
      age: clamp(Math.trunc(num(state.age, 25)), 18, 65),
      look: sanitizeLook(state.look, { uniform: identity.uniform }),
      hour: clamp(num(state.hour, 9), 0, 24),
      stats: { rides: clamp(Math.trunc(num(stats.rides)), 0, 100000), parcels: clamp(Math.trunc(num(stats.parcels)), 0, 100000), earned: clamp(num(stats.earned), 0, 100_000_000) },
      fin: String(state.fin || '').replace(/[^A-Z0-9]/gi, '').slice(0, 12),
      created: clamp(num(state.created, Date.now()), 0, Date.now()),
      pos,
      cars: car ? [{ id: String(car.id || '').slice(0, 24), x: clamp(num(car.x), -500, 500), z: clamp(num(car.z), -500, 500), h: clamp(num(car.h), -Math.PI * 4, Math.PI * 4) }] : []
    };
    await ensureProfile(req.player.sub);
    // Client yalnız yanacağı AZALDA bilər (artırmaq yalnız serverdə ödənişli doldurma ilə mümkündür).
    const fuelReport = state.fuelPct === undefined ? null : Math.round(clamp(num(state.fuelPct, 100), 0, 100));
    // Kilid altında: paralel alış/müalicə itməsin.
    const r = await withTx(async (db) => {
      const old = await db.query('SELECT game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE', [req.player.sub]);
      Object.assign(safe, reconcileVitals(old.rows[0]?.game_state || {}, state));
      const sleptAt = old.rows[0]?.game_state?.sleptAt;
      if (sleptAt) safe.sleptAt = sleptAt;
      const downedAt = old.rows[0]?.game_state?.downedAt;
      if (downedAt) safe.downedAt = downedAt;
      return db.query(`UPDATE player_profiles SET game_state=$2::jsonb,fuel=LEAST(fuel,COALESCE($3::int,fuel)),updated_at=NOW() WHERE player_id=$1 RETURNING ${PROFILE_COLS}`, [req.player.sub, JSON.stringify(safe), fuelReport]);
    });
    res.json({ ok: true, savedAt: new Date().toISOString(), profile: profilePayload(r.rows[0]) });
  }));

  app.get('/api/profile/transactions', requireAuth, wrap(async (req, res) => {
    const limit = clamp(Math.trunc(num(req.query.limit, 20)), 1, 50);
    const q = await pool.query('SELECT id,cash_delta,bank_delta,cash_after,bank_after,created_at FROM economy_transactions WHERE player_id=$1 ORDER BY id DESC LIMIT $2', [req.player.sub, limit]);
    res.json({ transactions: q.rows.map((row) => ({ id: Number(row.id), cashDelta: Number(row.cash_delta), bankDelta: Number(row.bank_delta), cashAfter: Number(row.cash_after), bankAfter: Number(row.bank_after), createdAt: row.created_at })) });
  }));

  // ---------- alışlar ----------
  app.post('/api/profile/purchase', requireAuth, wrap(async (req, res) => {
    const key = String(req.body?.item || '');
    const item = Object.hasOwn(RP_PURCHASES, key) ? RP_PURCHASES[key] : null;
    if (!item) throw new HttpError(400, 'Məhsul seçimi düzgün deyil.');
    await ensureProfile(req.player.sub);
    const st = await pool.query('SELECT game_state FROM player_profiles WHERE player_id=$1', [req.player.sub]);
    if (st.rows[0]?.game_state?.downedAt) throw new HttpError(409, 'Huşsuz vəziyyətdə alış etmək olmaz.');
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-$2,has_license=has_license OR $3,updated_at=NOW()
      WHERE player_id=$1 AND cash>=$2 AND ($4::boolean IS FALSE OR NOT has_license) RETURNING ${PROFILE_COLS}`, [req.player.sub, item.price, key === 'license', key === 'license']);
    if (!r.rowCount) {
      const cur = await loadProfile(req.player.sub);
      if (key === 'license' && cur.has_license) throw new HttpError(409, 'Sürücülük vəsiqən artıq var.');
      throw new HttpError(409, 'Nağd balansın bu alış üçün kifayət etmir.');
    }
    await changeVitals(req.player.sub, item.effects);
    res.json({ purchased: true, item: key, price: item.price, effects: item.effects, profile: profilePayload(r.rows[0]) });
  }));

  const emsOnDuty = (req) => live.list(req.serverId).some((q) => q.faction === 'ems' && q.onDuty && q.accountId !== String(req.player.sub));

  app.post('/api/profile/down', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    let downedAt = 0;
    await changeVitals(req.player.sub, (s) => {
      downedAt = s.downedAt || Date.now();
      return { health: 0, downedAt };
    });
    const me = live.get(req.serverId, req.player.sub);
    if (me && !me.downed) {
      me.downed = true;
      for (const q of live.list(req.serverId)) if (q.faction === 'ems' && q.onDuty && q !== me) {
        live.notify(q, { type: 'system', text: `🚑 Çağırış: ${me.username} huşsuzdur (x ${Math.round(me.x)}, z ${Math.round(me.z)}). Yanına gedib /aid ${me.username} yaz.` });
      }
    }
    res.json({ wait: respawnWaitLeft(downedAt, emsOnDuty(req)) });
  }));

  app.post('/api/profile/respawn', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    const hasEms = emsOnDuty(req);
    const r = await withTx(async (db) => {
      const q = await db.query('SELECT game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE', [req.player.sub]);
      const s = q.rows[0].game_state || {};
      if (!s.downedAt) throw new HttpError(409, 'Huşsuz deyilsən.');
      const left = respawnWaitLeft(s.downedAt, hasEms);
      if (left) throw new HttpError(425, `EMS-i gözlə: ${left} saniyə qalıb.`);
      const v = decayVitals(s);
      const next = { ...s, ...v, health: 55, hunger: Math.max(v.hunger, 40), thirst: Math.max(v.thirst, 40), energy: Math.max(v.energy, 40), downedAt: 0 };
      return db.query(`UPDATE player_profiles SET cash=cash-LEAST(cash,$2),game_state=$3::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING ${PROFILE_COLS}`, [req.player.sub, RESPAWN_FEE, JSON.stringify(next)]);
    });
    const me = live.get(req.serverId, req.player.sub);
    if (me) me.downed = false;
    res.json({ fee: RESPAWN_FEE, profile: profilePayload(r.rows[0]) });
  }));

  app.post('/api/profile/sleep', requireAuth, wrap(async (req, res) => {
    const done = await changeVitals(req.player.sub, (s) => {
      if (Date.now() - num(s.sleptAt, 0) < 600_000) return null;
      const v = decayVitals(s);
      return { ...v, energy: 100, hunger: Math.max(25, v.hunger - 15), thirst: Math.max(25, v.thirst - 15), sleptAt: Date.now() };
    });
    if (!done) throw new HttpError(429, 'Yenicə yatmısan. Bir az sonra yenidən yoxla.');
    res.json({ vitals: done });
  }));

  app.get('/api/profile/progress', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    const [p, a] = await Promise.all([
      pool.query('SELECT cash,bank,job,mission_completed_count,daily_streak,game_state FROM player_profiles WHERE player_id=$1', [req.player.sub]),
      pool.query('SELECT achievement_key,unlocked_at FROM player_achievements WHERE player_id=$1 ORDER BY unlocked_at', [req.player.sub])
    ]);
    const row = p.rows[0]; const state = row.game_state || {};
    res.json({
      stats: {
        cash: Number(row.cash), bank: Number(row.bank), job: row.job, missions: Number(row.mission_completed_count || 0), dailyStreak: Number(row.daily_streak || 0),
        health: Math.round(num(state.health, 100)), hunger: Math.round(num(state.hunger, 100)), thirst: Math.round(num(state.thirst, 100)), energy: Math.round(num(state.energy, 100))
      },
      achievements: a.rows.map((x) => ({ key: x.achievement_key, unlockedAt: x.unlocked_at }))
    });
  }));

  // ---------- bank ----------
  app.post('/api/profile/bank', requireAuth, wrap(async (req, res) => {
    const amount = Number(req.body?.amount); const action = String(req.body?.action || '');
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000 || !['deposit', 'withdraw'].includes(action)) throw new HttpError(400, 'Məbləğ 1-1,000,000 ₼ arası tam ədəd olmalıdır.');
    await ensureProfile(req.player.sub);
    const sql = action === 'deposit'
      ? `UPDATE player_profiles SET cash=cash-$2,bank=bank+$2,updated_at=NOW() WHERE player_id=$1 AND cash>=$2 RETURNING ${PROFILE_COLS}`
      : `UPDATE player_profiles SET cash=cash+$2,bank=bank-$2,updated_at=NOW() WHERE player_id=$1 AND bank>=$2 RETURNING ${PROFILE_COLS}`;
    const r = await pool.query(sql, [req.player.sub, amount]);
    if (!r.rowCount) throw new HttpError(409, action === 'deposit' ? 'Nağd pulun kifayət etmir.' : 'Bank balansın kifayət etmir.');
    res.json({ profile: profilePayload(r.rows[0]) });
  }));

  // ---------- avtomobil / yanacaq / ev ----------
  app.post('/api/profile/vehicle/buy', requireAuth, wrap(async (req, res) => {
    const model = String(req.body?.model || 'modern');
    const spec = Object.hasOwn(VEHICLES, model) ? VEHICLES[model] : null;
    if (!spec) throw new HttpError(400, 'Avtomobil modeli düzgün deyil.');
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-$2,
        selected_vehicle=CASE WHEN cardinality(owned_vehicles)=0 THEN $3 ELSE selected_vehicle END,
        owned_vehicles=array_append(owned_vehicles,$3),vehicle=COALESCE(vehicle,$4),updated_at=NOW()
      WHERE player_id=$1 AND cash>=$2 AND NOT ($3=ANY(owned_vehicles)) RETURNING ${PROFILE_COLS}`, [req.player.sub, spec.price, model, spec.name]);
    if (!r.rowCount) {
      const cur = await loadProfile(req.player.sub);
      if ((cur.owned_vehicles || []).includes(model)) throw new HttpError(409, 'Bu avtomobilə artıq sahibsən.');
      throw new HttpError(409, `${spec.name} üçün ${spec.price.toLocaleString('en-US')} ₼ lazımdır.`);
    }
    res.json({ profile: profilePayload(r.rows[0]) });
  }));
  app.patch('/api/profile/vehicle/select', requireAuth, wrap(async (req, res) => {
    const selected = String(req.body?.selectedVehicle || '');
    if (!Object.hasOwn(VEHICLES, selected)) throw new HttpError(400, 'Avtomobil seçimi düzgün deyil.');
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET selected_vehicle=$2,updated_at=NOW() WHERE player_id=$1 AND $2=ANY(owned_vehicles) RETURNING ${PROFILE_COLS}`, [req.player.sub, selected]);
    if (!r.rowCount) throw new HttpError(409, 'Bu avtomobilə sahib deyilsən.');
    res.json({ profile: profilePayload(r.rows[0]) });
  }));
  app.post('/api/profile/home/rent', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-1200,home='Mərkəz mənzili',updated_at=NOW() WHERE player_id=$1 AND cash>=1200 AND home IS NULL RETURNING ${PROFILE_COLS}`, [req.player.sub]);
    if (!r.rowCount) {
      const cur = await loadProfile(req.player.sub);
      throw new HttpError(409, cur.home ? 'Artıq kirayə evin var.' : 'Kirayə üçün 1,200 ₼ lazımdır.');
    }
    res.json({ profile: profilePayload(r.rows[0]) });
  }));
  app.post('/api/profile/fuel/refill', requireAuth, wrap(async (req, res) => {
    const me = live.get(req.serverId, req.player.sub);
    if (!live.poiPresent(me, 'gas')) throw new HttpError(400, 'Yanacaq doldurmaq üçün yanacaq məntəqəsinin yanında olmalısan (və ya qısa müddət əvvəl sıçrayış etmisənsə gözləməlisən).');
    const out = await withTx(async (db) => {
      await ensureProfile(req.player.sub, db);
      const cur = (await db.query('SELECT fuel,cash,cardinality(owned_vehicles) AS cars FROM player_profiles WHERE player_id=$1 FOR UPDATE', [req.player.sub])).rows[0];
      if (!Number(cur.cars)) throw new HttpError(409, 'Yanacaq doldurmaq üçün şəxsi avtomobilin olmalıdır.');
      const fuel = Math.min(Number(cur.fuel), me?.fuel !== undefined ? Math.round(me.fuel) : Number(cur.fuel));
      if (fuel >= 100) throw new HttpError(409, 'Yanacaq çəni artıq doludur.');
      const cost = refillCost(fuel);
      if (Number(cur.cash) < cost) throw new HttpError(409, `Yanacaq doldurmaq üçün ${cost} ₼ lazımdır.`);
      const r = await db.query(`UPDATE player_profiles SET cash=cash-$2,fuel=100,updated_at=NOW() WHERE player_id=$1 RETURNING ${PROFILE_COLS}`, [req.player.sub, cost]);
      return { cost, profile: profilePayload(r.rows[0]) };
    });
    live.setFuel(req.serverId, req.player.sub, 100);
    res.json(out);
  }));

  // ---------- iş gəlirləri (taksi / kuryer) ----------
  app.post('/api/jobs/payout', requireAuth, wrap(async (req, res) => {
    const kind = String(req.body?.kind || '');
    const rule = Object.hasOwn(JOB_RULES, kind) ? JOB_RULES[kind] : null;
    if (!rule) throw new HttpError(400, 'İş növü düzgün deyil.');
    const result = jobFare(kind, req.body?.from, req.body?.to);
    if (!result) throw new HttpError(400, 'Marşrut məlumatı düzgün deyil.');
    const me = live.get(req.serverId, req.player.sub);
    if (!live.isPresent(me, req.body.to, 16)) throw new HttpError(400, 'Gəlir almaq üçün təyinat nöqtəsində olmalısan.');
    await ensureProfile(req.player.sub);
    if (kind !== 'courier') {
      const lic = await pool.query('SELECT has_license FROM player_profiles WHERE player_id=$1', [req.player.sub]);
      if (!lic.rows[0].has_license) throw new HttpError(403, 'Bu iş üçün sürücülük vəsiqəsi lazımdır.');
    }
    const r = await pool.query(`UPDATE player_profiles SET cash=cash+$2,
        job_earned_today=CASE WHEN job_earned_day=CURRENT_DATE THEN job_earned_today+$2 ELSE $2 END,
        job_earned_day=CURRENT_DATE,last_job_payout_at=NOW(),updated_at=NOW()
      WHERE player_id=$1 AND (last_job_payout_at IS NULL OR last_job_payout_at<NOW()-make_interval(secs => $3))
        AND (CASE WHEN job_earned_day=CURRENT_DATE THEN job_earned_today ELSE 0 END)+$2<=$4
      RETURNING ${PROFILE_COLS}`, [req.player.sub, result.fare, rule.cooldown, rule.dailyCap]);
    if (!r.rowCount) throw new HttpError(429, 'Gəlir həddinə çatdın və ya çox tez-tez əməliyyat edirsən. Bir az gözlə.');
    res.json({ fare: result.fare, profile: profilePayload(r.rows[0]) });
  }));

  // ---------- fraksiya missiyaları ----------
  async function missionContext(playerId) {
    const q = await pool.query(`SELECT pp.job,pp.task_progress,pp.mission_step,fm.faction_key,fm.on_duty
        FROM player_profiles pp LEFT JOIN faction_members fm ON fm.player_id=pp.player_id WHERE pp.player_id=$1`, [playerId]);
    return q.rows[0];
  }
  app.get('/api/missions/current', requireAuth, wrap(async (req, res) => {
    await ensureProfile(req.player.sub);
    const row = await missionContext(req.player.sub);
    const info = missionForStep(row.job, row.mission_step);
    const eligible = Boolean(info) && JOB_TO_FACTION[row.job] === row.faction_key && Boolean(row.on_duty);
    res.json({
      job: row.job, progress: row.task_progress, eligible,
      reason: !info ? 'Bu peşə üçün missiya yoxdur.' : eligible ? null : 'Missiya üçün fraksiyada olmalı və növbədə (uniformada) olmalısan.',
      mission: eligible ? info.mission : null, step: eligible ? info.index + 1 : 0, total: info?.total || 0, radius: MISSION_RADIUS
    });
  }));
  app.post('/api/missions/complete', requireAuth, wrap(async (req, res) => {
    const out = await withTx(async (db) => {
      await ensureProfile(req.player.sub, db);
      const row = (await db.query(`SELECT pp.job,pp.task_progress,pp.mission_step,pp.mission_completed_count,fm.faction_key,fm.on_duty
          FROM player_profiles pp LEFT JOIN faction_members fm ON fm.player_id=pp.player_id WHERE pp.player_id=$1 FOR UPDATE OF pp`, [req.player.sub])).rows[0];
      const info = missionForStep(row.job, row.mission_step);
      if (!info) throw new HttpError(400, 'Əvvəl fraksiyaya qoşul.');
      if (JOB_TO_FACTION[row.job] !== row.faction_key || !row.on_duty) throw new HttpError(403, 'Missiya üçün növbədə olmalısan.');
      const me = live.get(req.serverId, req.player.sub);
      if (!live.isPresent(me, info.mission, MISSION_RADIUS)) throw new HttpError(400, 'Missiya nöqtəsinə yaxınlaş və tapşırığı orada tamamla.');
      const payout = missionPayout(row.task_progress);
      const count = Number(row.mission_completed_count) + 1;
      const bonus = count === 10 ? 500 : 0;
      const u = await db.query(`UPDATE player_profiles SET cash=cash+$2,mission_completed_count=mission_completed_count+1,
          task_progress=CASE WHEN task_progress=2 THEN 0 ELSE task_progress+1 END,mission_step=mission_step+1,last_task_at=NOW(),updated_at=NOW()
        WHERE player_id=$1 AND (last_task_at IS NULL OR last_task_at<NOW()-make_interval(secs => $3)) RETURNING ${PROFILE_COLS},mission_step`,
      [req.player.sub, payout + bonus, MISSION_COOLDOWN_SECONDS]);
      if (!u.rowCount) throw new HttpError(429, `Növbəti missiya üçün ${MISSION_COOLDOWN_SECONDS} saniyə gözlə.`);
      if (bonus) await db.query("INSERT INTO player_achievements(player_id,achievement_key) VALUES($1,'first_10_missions') ON CONFLICT DO NOTHING", [req.player.sub]);
      const next = missionForStep(row.job, u.rows[0].mission_step);
      return { profile: profilePayload(u.rows[0]), reward: payout + bonus, achievement: Boolean(bonus), mission: next.mission, step: next.index + 1, total: next.total };
    });
    res.json(out);
  }));

  // ---------- dostlar ----------
  app.get('/api/friends', requireAuth, wrap(async (req, res) => {
    const [friends, incoming] = await Promise.all([
      pool.query(`SELECT p.username FROM player_friends f JOIN players p ON p.id=CASE WHEN f.requester_id=$1 THEN f.addressee_id ELSE f.requester_id END
        WHERE (f.requester_id=$1 OR f.addressee_id=$1) AND f.status='accepted' ORDER BY p.username`, [req.player.sub]),
      pool.query("SELECT p.username FROM player_friends f JOIN players p ON p.id=f.requester_id WHERE f.addressee_id=$1 AND f.status='pending' ORDER BY f.created_at DESC", [req.player.sub])
    ]);
    const names = friends.rows.map((r) => r.username);
    res.json({ friends: names, incoming: incoming.rows.map((r) => r.username), online: names.filter((n) => live.findByUsername(req.serverId, n)) });
  }));
  app.post('/api/friends/request', requireAuth, wrap(async (req, res) => {
    const username = String(req.body?.username || '').trim();
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username) || username.toLowerCase() === req.player.username.toLowerCase()) throw new HttpError(400, 'Düzgün dost istifadəçi adı yazın.');
    const target = await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)', [username]);
    if (!target.rowCount) throw new HttpError(404, 'Bu oyunçu tapılmadı.');
    const targetId = String(target.rows[0].id);
    const exists = await pool.query('SELECT status FROM player_friends WHERE (requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1)', [req.player.sub, targetId]);
    if (exists.rowCount) throw new HttpError(409, exists.rows[0].status === 'accepted' ? 'Bu oyunçu artıq dostundur.' : 'Dostluq sorğusu artıq mövcuddur.');
    await pool.query('INSERT INTO player_friends(requester_id,addressee_id) VALUES($1,$2)', [req.player.sub, targetId]);
    res.status(201).json({ ok: true, message: 'Dostluq sorğusu göndərildi.' });
  }));
  app.post('/api/friends/accept', requireAuth, wrap(async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const r = await pool.query(`UPDATE player_friends f SET status='accepted' FROM players p
      WHERE f.requester_id=p.id AND f.addressee_id=$1 AND lower(p.username)=lower($2) AND f.status='pending' RETURNING f.requester_id`, [req.player.sub, username]);
    if (!r.rowCount) throw new HttpError(404, 'Gözləyən dostluq sorğusu tapılmadı.');
    res.json({ ok: true, message: 'Artıq dostsunuz.' });
  }));
}

export { FACTION_BASE };
