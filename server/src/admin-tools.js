import { changeVitals } from './vitals.js';
import { pool, withTx, HttpError } from './db.js';
import { clamp, num, isAdminRole, roleLevel, canModerateRole, sanitizeChatText, isInsideMap, POIS } from './game-rules.js';

// Rütbə səviyyəsi: 1 = ən yüksək, 10 = ən aşağı. Dəyər = əmri işlədə bilən ən aşağı səviyyə.
export const ADMIN_TOOLS = {
  players: 10, reports: 10, closereport: 10, a: 10, tp: 9, bring: 9, return: 9, heal: 9, revive: 9, spec: 9, warn: 9,
  jail: 8, unjail: 8, inv: 8, noclip: 8, fix: 8, speed: 7, god: 7, veh: 7, dv: 7, weather: 6, time: 6, healall: 6, givemoney: 2, takemoney: 2
};
export const canUseTool = (role, cmd) => Object.hasOwn(ADMIN_TOOLS, cmd) && isAdminRole(role) && roleLevel(role) <= ADMIN_TOOLS[cmd];
export const VEHICLE_IDS = ['modern', 'wedge', 'police_lambo', 'police_shelby', 'police_gtr'];
export const JAIL = { x: POIS.police.x, z: POIS.police.z, r: 8 };
const WEATHERS = ['clear', 'cloudy', 'rain'];

async function findAccount(name) {
  const row = (await pool.query('SELECT id,username,role FROM players WHERE lower(username)=lower($1)', [String(name || '')])).rows[0];
  if (!row) throw new HttpError(404, 'Oyunçu tapılmadı.');
  return row;
}

export async function runAdminTool({ player, role, cmd, args, live, audit }) {
  if (!canUseTool(role, cmd)) throw new HttpError(403, 'Bu əmri icra etmək səlahiyyətin yoxdur.');
  const sid = player.serverId;
  const log = (targetId, details = {}) => audit(player.accountId, targetId, cmd, details, sid);
  const online = (name) => {
    const t = name ? live.findByUsername(sid, name) : player;
    if (!t) throw new HttpError(404, 'Oyunçu onlayn deyil.');
    return t;
  };
  // Özündən yüksək / bərabər rütbəli adminə təsir etmək olmaz.
  const guard = (t) => { if (t !== player && !canModerateRole(role, t.role)) throw new HttpError(403, 'Bu rütbəyə müdaxilə edə bilməzsən.'); return t; };
  const send = (t, action, data = {}) => live.notify(t, { type: 'admin', action, ...data });

  switch (cmd) {
    case 'players': return live.list(sid).map((p) => `${p.username} (${p.name})${p.role !== 'player' ? ' ★' : ''}`).join(' · ');
    case 'a': {
      const text = sanitizeChatText(args.join(' '), 200);
      for (const p of live.list(sid)) if (isAdminRole(p.role)) live.notify(p, { type: 'system', text: `[A-CHAT] ${player.username}: ${text}` });
      return null;
    }
    case 'reports': {
      const q = await pool.query("SELECT r.id,a.username AS by,b.username AS on,r.reason FROM player_reports r LEFT JOIN players a ON a.id=r.reporter_id LEFT JOIN players b ON b.id=r.reported_id WHERE r.status='open' ORDER BY r.id LIMIT 5");
      return q.rows.length ? q.rows.map((r) => `#${r.id} ${r.by} → ${r.on}: ${r.reason}`).join(' | ') : 'Açıq şikayət yoxdur.';
    }
    case 'closereport': {
      const r = await pool.query("UPDATE player_reports SET status='closed' WHERE id=$1", [Math.trunc(num(args[0]))]);
      await log(null, { report: args[0] }); return r.rowCount ? 'Şikayət bağlandı.' : 'Tapılmadı.';
    }
    case 'god': case 'noclip': case 'inv': {
      player[cmd] = !player[cmd];
      if (cmd === 'inv') live.setInvisible(player, player.inv);
      send(player, cmd, { on: player[cmd] }); await log(null, { on: player[cmd] });
      return `${cmd.toUpperCase()}: ${player[cmd] ? 'aktiv' : 'söndü'}`;
    }
    case 'speed': {
      player.boost = clamp(num(args[0], 1), 1, 8); send(player, 'speed', { value: player.boost }); return `Sürət x${player.boost}`;
    }
    case 'tp': {
      let to;
      if (args.length >= 2) to = { x: num(args[0], NaN), z: num(args[1], NaN) };
      else to = POIS[args[0]] || online(args[0]);
      if (!isInsideMap(to.x, to.z)) throw new HttpError(400, 'İstifadə: /tp ad | /tp məkan | /tp x z');
      player.back = { x: player.x, z: player.z }; live.teleport(player, to.x + 1.5, to.z); await log(to.accountId || null, { x: to.x, z: to.z });
      return 'Teleport olundun.';
    }
    case 'spec': {
      const t = online(args[0]);
      if (t === player) { send(player, 'spec', { id: null }); return 'Müşahidə bitdi.'; }
      player.inv = true; live.setInvisible(player, true); send(player, 'inv', { on: true }); send(player, 'spec', { id: t.id });
      await log(t.accountId); return `${t.username} izlənilir. Bitirmək: /spec`;
    }
    case 'bring': {
      const t = guard(online(args[0])); t.back = { x: t.x, z: t.z }; live.teleport(t, player.x + 1.5, player.z); await log(t.accountId); return `${t.username} gətirildi.`;
    }
    case 'return': {
      const t = guard(online(args[0])); if (!t.back) return 'Geri qaytarılacaq mövqe yoxdur.';
      live.teleport(t, t.back.x, t.back.z); t.back = null; return `${t.username} geri qaytarıldı.`;
    }
    case 'heal': case 'revive': { const t = online(args[0]); await changeVitals(t.accountId, { health: 100, hunger: 100, thirst: 100, energy: 100 }); t.downed = false; send(t, 'heal'); await log(t.accountId); return `${t.username} sağaldıldı.`; }
    case 'healall': { for (const p of live.list(sid)) { await changeVitals(p.accountId, { health: 100, hunger: 100, thirst: 100, energy: 100 }); p.downed = false; send(p, 'heal'); } await log(null); return 'Hamı sağaldıldı.'; }
    case 'fix': { send(online(args[0]), 'fix'); return 'Avtomobil təmir edildi və çən dolduruldu.'; }
    case 'veh': {
      const model = args[0] || 'modern';
      if (!VEHICLE_IDS.includes(model)) throw new HttpError(400, `Modellər: ${VEHICLE_IDS.join(', ')}`);
      send(player, 'veh', { model }); await log(null, { model }); return null;
    }
    case 'dv': { send(player, 'dv'); return null; }
    case 'weather': case 'time': {
      const value = cmd === 'time' ? clamp(num(args[0], 12), 0, 23.99) : args[0];
      if (cmd === 'weather' && !WEATHERS.includes(value)) throw new HttpError(400, `Hava: ${WEATHERS.join(', ')}`);
      live.setWorld(sid, { [cmd === 'time' ? 'hour' : 'weather']: value }); await log(null, { value }); return `${cmd}: ${value}`;
    }
    case 'warn': {
      const target = await findAccount(args[0]); guard({ role: target.role });
      const reason = sanitizeChatText(args.slice(1).join(' '), 180) || 'Qayda pozuntusu';
      const n = (await pool.query('UPDATE players SET warn_count=warn_count+1 WHERE id=$1 RETURNING warn_count', [target.id])).rows[0].warn_count;
      const t = live.findByUsername(sid, target.username);
      if (t) live.notify(t, { type: 'error', message: `Xəbərdarlıq ${n}/3: ${reason}` });
      if (n >= 3) {
        await pool.query("UPDATE players SET warn_count=0,banned_until=NOW()+INTERVAL '1 day',ban_reason='3 xəbərdarlıq' WHERE id=$1", [target.id]);
        live.disconnect(sid, target.id, 4003, 'Banned');
      }
      await log(target.id, { reason, count: n }); return `${target.username}: xəbərdarlıq ${n}/3`;
    }
    case 'jail': case 'unjail': {
      const target = await findAccount(args[0]); guard({ role: target.role });
      const mins = cmd === 'jail' ? clamp(Math.trunc(num(args[1], 10)), 1, 180) : 0;
      await pool.query('UPDATE players SET jailed_until=CASE WHEN $2::int>0 THEN NOW()+make_interval(mins => $2::int) END WHERE id=$1', [target.id, mins]);
      const t = live.findByUsername(sid, target.username);
      if (t) { t.jailedUntil = mins ? Date.now() + mins * 60_000 : 0; if (mins) live.teleport(t, JAIL.x, JAIL.z); live.notify(t, { type: 'system', text: mins ? `Sən ${mins} dəqiqəlik həbs edildin.` : 'Həbsdən azad edildin.' }); }
      await log(target.id, { minutes: mins }); return mins ? `${target.username} həbs edildi (${mins} dəq).` : `${target.username} azad edildi.`;
    }
    case 'givemoney': case 'takemoney': {
      const target = await findAccount(args[0]);
      const amount = Math.trunc(num(args[1]));
      if (amount < 1 || amount > 1_000_000) throw new HttpError(400, `İstifadə: /${cmd} ad məbləğ`);
      await pool.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT DO NOTHING', [target.id]);
      await pool.query('UPDATE player_profiles SET cash=GREATEST(0,cash+$2) WHERE player_id=$1', [target.id, cmd === 'givemoney' ? amount : -amount]);
      const t = live.findByUsername(sid, target.username); if (t) send(t, 'profile');
      await log(target.id, { amount }); return `${target.username}: ${cmd === 'givemoney' ? '+' : '-'}${amount} ₼`;
    }
    default: throw new HttpError(404, 'Naməlum əmr.');
  }
}

/** Oyunçudan oyunçuya nağd pul (yalnız yan-yana olduqda). */
export async function payPlayer({ player, args, live }) {
  const target = live.findByUsername(player.serverId, args[0]);
  const amount = Math.trunc(num(args[1]));
  if (!target || target === player || amount < 1 || amount > 100_000) throw new HttpError(400, 'İstifadə: /pay ad məbləğ');
  if (target.inv || Math.hypot(target.x - player.x, target.z - player.z) > 4) throw new HttpError(400, 'Oyunçuya yaxınlaş.');
  await withTx(async (db) => {
    const r = await db.query('UPDATE player_profiles SET cash=cash-$2 WHERE player_id=$1 AND cash>=$2', [player.accountId, amount]);
    if (!r.rowCount) throw new HttpError(409, 'Nağd pulun kifayət etmir.');
    const u = await db.query('UPDATE player_profiles SET cash=cash+$2 WHERE player_id=$1', [target.accountId, amount]);
    if (!u.rowCount) throw new HttpError(409, 'Köçürmə alınmadı.');
  });
  for (const p of [player, target]) live.notify(p, { type: 'admin', action: 'profile' });
  live.notify(target, { type: 'system', text: `${player.name} sənə ${amount} ₼ verdi.` });
  return `${target.name} adlı şəxsə ${amount} ₼ verdin.`;
}
