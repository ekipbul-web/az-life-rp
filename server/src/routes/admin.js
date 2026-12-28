import { pool, HttpError } from '../db.js';
import { requireAuth, wrap } from '../auth.js';
import { getActorRole, auditAdmin, runModeration, MODERATION_ACTIONS } from '../moderation.js';
import {
  ADMIN_RANKS, ORG_ROLES, ADMIN_PERMISSIONS, FACTIONS, hasPermission, isAdminRole, roleLevel, canModerateRole
} from '../game-rules.js';

async function requirePermission(req, permission) {
  const role = await getActorRole(req.player.sub);
  if (!hasPermission(role, permission)) throw new HttpError(403, 'Bu əməliyyat üçün səlahiyyətin yoxdur.');
  return role;
}

export function registerAdminRoutes(app, { live }) {
  app.get('/api/admin/me', requireAuth, wrap(async (req, res) => {
    const role = await getActorRole(req.player.sub);
    res.json({ role, isAdmin: isAdminRole(role), permissions: ADMIN_PERMISSIONS[role] || [], ranks: ADMIN_RANKS, organizationRoles: ORG_ROLES });
  }));

  app.get('/api/admin/dashboard', requireAuth, wrap(async (req, res) => {
    await requirePermission(req, 'admin.users.view');
    const [users, reports, admins] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS total FROM players'),
      pool.query("SELECT COUNT(*)::int AS open FROM player_reports WHERE status='open'"),
      pool.query("SELECT COUNT(*)::int AS total FROM players WHERE role <> 'player'")
    ]);
    res.json({
      server: req.serverId,
      online: live.count(req.serverId),
      totalUsers: users.rows[0].total,
      openReports: reports.rows[0].open,
      admins: admins.rows[0].total
    });
  }));

  app.get('/api/admin/reports', requireAuth, wrap(async (req, res) => {
    await requirePermission(req, 'admin.reports.manage');
    const q = await pool.query(`SELECT r.id,r.reason,r.status,r.created_at,
      reporter.username AS reporter,reported.username AS reported
      FROM player_reports r
      LEFT JOIN players reporter ON reporter.id=r.reporter_id
      LEFT JOIN players reported ON reported.id=r.reported_id
      ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'reviewed' THEN 1 ELSE 2 END, r.created_at DESC
      LIMIT 100`);
    res.json({ reports: q.rows });
  }));

  app.patch('/api/admin/reports/:id', requireAuth, wrap(async (req, res) => {
    await requirePermission(req, 'admin.reports.manage');
    const id = Number(req.params.id);
    const status = String(req.body?.status || '');
    if (!Number.isSafeInteger(id) || id < 1 || !['open', 'reviewed', 'closed'].includes(status)) {
      throw new HttpError(400, 'Şikayət ID-si və status düzgün deyil.');
    }
    const q = await pool.query('UPDATE player_reports SET status=$2 WHERE id=$1 RETURNING id,status,reported_id', [id, status]);
    if (!q.rowCount) throw new HttpError(404, 'Şikayət tapılmadı.');
    await auditAdmin(req.player.sub, q.rows[0].reported_id, 'report_status', { reportId: id, status }, req.serverId);
    res.json({ report: q.rows[0] });
  }));

  app.get('/api/admin/users', requireAuth, wrap(async (req, res) => {
    await requirePermission(req, 'admin.users.view');
    const q = await pool.query(`SELECT p.id,p.username,p.role,p.created_at,p.banned_until,p.muted_until,fm.faction_key,fm.rank_key
      FROM players p LEFT JOIN faction_members fm ON fm.player_id=p.id ORDER BY p.id DESC LIMIT 100`);
    res.json({ users: q.rows });
  }));

  app.post('/api/admin/roles/assign', requireAuth, wrap(async (req, res) => {
    const actorRole = await getActorRole(req.player.sub);
    if (!hasPermission(actorRole, 'admin.roles.assign') && !hasPermission(actorRole, 'admin.roles.assign.lower')) throw new HttpError(403, 'Rütbə vermək səlahiyyətin yoxdur.');
    const targetName = String(req.body?.username || '').trim(); const newRole = String(req.body?.role || 'player');
    if (!targetName || (!ADMIN_RANKS.includes(newRole) && newRole !== 'player')) throw new HttpError(400, 'İstifadəçi və ya rütbə düzgün deyil.');
    const isPM = actorRole === 'Project Management';
    if (newRole !== 'player' && !isPM && roleLevel(newRole) <= roleLevel(actorRole)) throw new HttpError(403, 'Yalnız özündən aşağı admin rütbəsi verə bilərsən.');
    if (newRole === 'Project Management' && (!isPM || targetName.toLowerCase() !== req.player.username.toLowerCase())) throw new HttpError(403, 'Project Management rütbəsi ötürülə bilməz.');
    const existing = (await pool.query('SELECT id,role FROM players WHERE lower(username)=lower($1)', [targetName])).rows[0];
    if (!existing) throw new HttpError(404, 'Oyunçu tapılmadı.');
    if (!isPM && !canModerateRole(actorRole, existing.role)) throw new HttpError(403, 'Özünə bərabər və ya daha yüksək rütbəni dəyişə bilməzsən.');
    const q = await pool.query('UPDATE players SET role=$2 WHERE id=$1 RETURNING id,username,role', [existing.id, newRole]);
    await auditAdmin(req.player.sub, existing.id, 'role_assign', { role: newRole }, req.serverId);
    res.json({ user: q.rows[0] });
  }));

  app.post('/api/admin/org-roles/assign', requireAuth, wrap(async (req, res) => {
    const actorRole = await getActorRole(req.player.sub);
    if (!hasPermission(actorRole, 'admin.roles.assign') && !hasPermission(actorRole, 'admin.roles.assign.lower')) throw new HttpError(403, 'Təşkilat rütbəsi vermək səlahiyyətin yoxdur.');
    const username = String(req.body?.username || '').trim(); const faction = String(req.body?.faction || ''); const rank = String(req.body?.rank || '');
    if (!['police', 'ems', 'news'].includes(faction) || !['leader', 'deputy_leader', 'member'].includes(rank) || !username) throw new HttpError(400, 'Təşkilat və rütbə düzgün deyil.');
    const target = (await pool.query('SELECT id,role FROM players WHERE lower(username)=lower($1)', [username])).rows[0];
    if (!target) throw new HttpError(404, 'Oyunçu tapılmadı.');
    if (!canModerateRole(actorRole, target.role)) throw new HttpError(403, 'Özünə bərabər və ya daha yüksək rütbəli adminə təşkilat rütbəsi verə bilməzsən.');
    await pool.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT DO NOTHING', [target.id]);
    await pool.query(`INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3)
      ON CONFLICT(player_id) DO UPDATE SET faction_key=EXCLUDED.faction_key,rank_key=EXCLUDED.rank_key,on_duty=CASE WHEN faction_members.faction_key=EXCLUDED.faction_key THEN faction_members.on_duty ELSE FALSE END`, [target.id, faction, rank]);
    await pool.query('UPDATE player_profiles SET job=$2,updated_at=NOW() WHERE player_id=$1', [target.id, FACTIONS[faction].job]);
    await auditAdmin(req.player.sub, target.id, 'org_role_assign', { faction, rank }, req.serverId);
    await live.refreshIdentity(req.serverId, target.id);
    res.json({ ok: true, username, faction, rank });
  }));

  app.get('/api/admin/audit', requireAuth, wrap(async (req, res) => {
    await requirePermission(req, 'admin.audit.view');
    const q = await pool.query(`SELECT l.id,a.username AS actor,t.username AS target,l.action,l.details,l.server_id,l.created_at
      FROM admin_action_logs l LEFT JOIN players a ON a.id=l.actor_id LEFT JOIN players t ON t.id=l.target_id ORDER BY l.id DESC LIMIT 100`);
    res.json({ logs: q.rows });
  }));

  app.post('/api/admin/moderate', requireAuth, wrap(async (req, res) => {
    const action = String(req.body?.action || '');
    if (!MODERATION_ACTIONS.includes(action)) throw new HttpError(400, 'Əmr düzgün deyil.');
    const text = await runModeration(live, {
      actorId: req.player.sub, serverId: req.serverId, action, targetName: req.body?.username,
      minutes: req.body?.minutes, days: req.body?.days, reason: req.body?.reason, message: req.body?.message
    });
    res.json({ ok: true, action, message: text });
  }));
}
