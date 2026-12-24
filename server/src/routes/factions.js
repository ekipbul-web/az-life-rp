import { pool, withTx, HttpError } from '../db.js';
import { requireAuth, wrap } from '../auth.js';
import { getActorRole } from '../moderation.js';
import { FACTIONS, FACTION_BASE, UNIFORM_FACTIONS, hasPermission } from '../game-rules.js';

async function ensureProfile(id, db = pool) {
  await db.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING', [id]);
}

export function registerFactionRoutes(app, { live }) {
  app.get('/api/factions', requireAuth, wrap(async (req, res) => {
    const [m, a] = await Promise.all([
      pool.query('SELECT faction_key,rank_key,joined_at,on_duty FROM faction_members WHERE player_id=$1', [req.player.sub]),
      pool.query('SELECT faction_key,status,created_at FROM faction_applications WHERE player_id=$1 ORDER BY created_at DESC LIMIT 1', [req.player.sub])
    ]);
    const factions = Object.entries(FACTIONS).filter(([, v]) => !v.closed).map(([key, v]) => ({ key, ...v, uniform: UNIFORM_FACTIONS.includes(key) }));
    res.json({ factions, membership: m.rows[0] || null, application: a.rows[0] || null });
  }));

  app.post('/api/factions/apply', requireAuth, wrap(async (req, res) => {
    const key = String(req.body?.faction || '');
    const faction = Object.hasOwn(FACTIONS, key) ? FACTIONS[key] : null;
    if (!faction || faction.closed) throw new HttpError(400, 'Fraksiya seçimi düzgün deyil.');
    const note = String(req.body?.note || '').replace(/[<>]/g, '').trim().slice(0, 240);
    const result = await withTx(async (db) => {
      await ensureProfile(req.player.sub, db);
      await db.query('SELECT 1 FROM player_profiles WHERE player_id=$1 FOR UPDATE', [req.player.sub]);
      if ((await db.query('SELECT 1 FROM faction_members WHERE player_id=$1', [req.player.sub])).rowCount) throw new HttpError(409, 'Artıq bir fraksiyanın üzvüsən.');
      if ((await db.query("SELECT 1 FROM faction_applications WHERE player_id=$1 AND status='pending'", [req.player.sub])).rowCount) throw new HttpError(409, 'Artıq baxılmamış müraciətin var.');
      if (['taxi', 'courier', 'mechanic'].includes(key)) {
        await db.query('INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3)', [req.player.sub, key, 'worker']);
        await db.query('UPDATE player_profiles SET job=$2,task_progress=0,mission_step=0,updated_at=NOW() WHERE player_id=$1', [req.player.sub, faction.job]);
        return { joined: true, message: 'Xidmətə qəbul olundun.' };
      }
      await db.query('INSERT INTO faction_applications(player_id,faction_key,note) VALUES($1,$2,$3)', [req.player.sub, key, note]);
      return { joined: false, message: 'Müraciətin rəhbərliyə göndərildi.' };
    });
    res.status(201).json({ ok: true, ...result });
  }));

  async function reviewerScope(playerId) {
    const role = await getActorRole(playerId);
    if (hasPermission(role, 'admin.factions.manage')) return { all: true };
    const lead = await pool.query("SELECT faction_key FROM faction_members WHERE player_id=$1 AND rank_key IN ('leader','deputy_leader')", [playerId]);
    return lead.rowCount ? { all: false, faction: lead.rows[0].faction_key } : null;
  }
  app.get('/api/factions/applications', requireAuth, wrap(async (req, res) => {
    const scope = await reviewerScope(req.player.sub);
    if (!scope) throw new HttpError(403, 'Fraksiya müraciətlərinə baxmaq səlahiyyətin yoxdur.');
    const q = await pool.query(`SELECT a.id,p.username,a.faction_key,a.note,a.created_at FROM faction_applications a JOIN players p ON p.id=a.player_id
      WHERE a.status='pending' AND ($1::text IS NULL OR a.faction_key=$1) ORDER BY a.created_at`, [scope.all ? null : scope.faction]);
    res.json({ applications: q.rows });
  }));
  // Əvvəl: yalnız admin icazəsi yoxlanırdı, rəhbərlər təsdiq edə bilmirdi və `db.release()` iki dəfə çağırılırdı.
  app.post('/api/factions/applications/:id/review', requireAuth, wrap(async (req, res) => {
    const id = Number(req.params.id); const decision = String(req.body?.decision || '');
    if (!Number.isSafeInteger(id) || id < 1 || !['approve', 'reject'].includes(decision)) throw new HttpError(400, 'Sorğu düzgün deyil.');
    const scope = await reviewerScope(req.player.sub);
    if (!scope) throw new HttpError(403, 'Bu əməliyyat üçün səlahiyyətin yoxdur.');
    const applicant = await withTx(async (db) => {
      const q = await db.query("SELECT * FROM faction_applications WHERE id=$1 AND status='pending' FOR UPDATE", [id]);
      if (!q.rowCount) throw new HttpError(404, 'Gözləyən müraciət tapılmadı.');
      const a = q.rows[0];
      if (!scope.all && scope.faction !== a.faction_key) throw new HttpError(403, 'Bu fraksiyanın müraciətini idarə edə bilməzsən.');
      if (String(a.player_id) === req.player.sub) throw new HttpError(403, 'Öz müraciətini təsdiq edə bilməzsən.');
      if (decision === 'approve') {
        if ((await db.query('SELECT 1 FROM faction_members WHERE player_id=$1', [a.player_id])).rowCount) throw new HttpError(409, 'Oyunçu artıq başqa fraksiyadadır.');
        await db.query('INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3)', [a.player_id, a.faction_key, 'recruit']);
        await db.query('UPDATE player_profiles SET job=$2,task_progress=0,mission_step=0,updated_at=NOW() WHERE player_id=$1', [a.player_id, FACTIONS[a.faction_key].job]);
      }
      await db.query('UPDATE faction_applications SET status=$2,reviewed_at=NOW(),reviewed_by=$3 WHERE id=$1', [id, decision === 'approve' ? 'approved' : 'rejected', req.player.sub]);
      return a.player_id;
    });
    await live.refreshIdentity(req.serverId, applicant);
    res.json({ ok: true, decision });
  }));

  app.post('/api/factions/leave', requireAuth, wrap(async (req, res) => {
    const q = await pool.query('DELETE FROM faction_members WHERE player_id=$1 RETURNING faction_key', [req.player.sub]);
    if (!q.rowCount) throw new HttpError(409, 'Heç bir fraksiyanın üzvü deyilsən.');
    await pool.query("UPDATE player_profiles SET job='İşsiz',task_progress=0,mission_step=0,updated_at=NOW() WHERE player_id=$1", [req.player.sub]);
    await live.refreshIdentity(req.serverId, req.player.sub);
    res.json({ ok: true });
  }));

  // Növbə (duty): uniforma yalnız serverin təsdiq etdiyi növbədə görünür və hamıya yayılır.
  app.post('/api/factions/vehicle', requireAuth, wrap(async (req, res) => {
    const model = String(req.body?.model || '');
    const allowed = ['police_lambo', 'police_shelby', 'police_gtr'];
    if (!allowed.includes(model)) throw new HttpError(400, 'Polis avtomobili seçimi düzgün deyil.');
    const membership = (await pool.query('SELECT faction_key,on_duty FROM faction_members WHERE player_id=$1', [req.player.sub])).rows[0];
    if (!membership || membership.faction_key !== 'police' || !membership.on_duty) throw new HttpError(403, 'Polis avtomobili yalnız növbədə olan LSPD əməkdaşlarına verilir.');
    const me = live.get(req.serverId, req.player.sub);
    if (!live.poiPresent(me, FACTION_BASE.police)) throw new HttpError(400, 'Patrul avtomobilini yalnız polis bazasında çağıra bilərsən.');
    res.json({ ok: true, model });
  }));

  app.post('/api/factions/duty', requireAuth, wrap(async (req, res) => {
    const on = Boolean(req.body?.on);
    const m = (await pool.query('SELECT faction_key FROM faction_members WHERE player_id=$1', [req.player.sub])).rows[0];
    if (!m || !UNIFORM_FACTIONS.includes(m.faction_key)) throw new HttpError(409, 'Növbə yalnız Polis, EMS və News üzvləri üçündür.');
    if (on) {
      const me = live.get(req.serverId, req.player.sub);
      if (!live.poiPresent(me, FACTION_BASE[m.faction_key])) throw new HttpError(400, 'Növbəyə başlamaq üçün fraksiyanın bazasında olmalısan.');
    }
    await pool.query('UPDATE faction_members SET on_duty=$2 WHERE player_id=$1', [req.player.sub, on]);
    const p = await live.refreshIdentity(req.serverId, req.player.sub);
    res.json({ ok: true, onDuty: on, uniform: on ? m.faction_key : null, faction: m.faction_key, online: Boolean(p) });
  }));
}
