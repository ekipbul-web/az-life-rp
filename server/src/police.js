import { pool, HttpError } from './db.js';
import { num, sanitizeChatText, POIS } from './game-rules.js';

export const POLICE_COMMANDS = ['cuff', 'uncuff', 'drag', 'frisk', 'wanted', 'clear', 'fine', 'arrest', 'mdc', 'record'];
export const CUFFED_BLOCKED = ['pay', 'give', 'use', 'offer', 'accept', 'buy'];
export const CUFF_MS = 10 * 60_000; // qandal əbədi qalmır
export const cuffs = new Map(); // server:hesab -> bitmə vaxtı
export const cuffKey = (p) => `${p.serverId}:${p.accountId}`;
export const isCuffed = (p) => (cuffs.get(cuffKey(p)) || 0) > Date.now();

export async function runPoliceCommand({ player, cmd, args, live }) {
  if (player.faction !== 'police' || !player.onDuty) throw new HttpError(403, 'Bu əmr yalnız növbədə olan polis üçündür.');
  if (isCuffed(player)) throw new HttpError(403, 'Qandallı halda mümkün deyil.');
  if (cmd === 'mdc') {
    const q = await pool.query('SELECT username,wanted FROM players WHERE wanted>0 ORDER BY wanted DESC LIMIT 10');
    return q.rows.length ? `Axtarışda: ${q.rows.map((r) => `${r.username} ${'★'.repeat(r.wanted)}`).join(' · ')}` : 'Axtarışda heç kim yoxdur.';
  }
  const row = (await pool.query('SELECT id,username,wanted FROM players WHERE lower(username)=lower($1)', [String(args[0] || '')])).rows[0];
  if (!row) throw new HttpError(404, 'Oyunçu tapılmadı.');
  if (String(row.id) === String(player.accountId)) throw new HttpError(400, 'Özünə tətbiq edə bilməzsən.');
  const target = live.findByUsername(player.serverId, row.username);
  const near = () => {
    if (!target || target.inv || Math.hypot(target.x - player.x, target.z - player.z) > 5) throw new HttpError(400, 'Şübhəli yanında deyil.');
    return target;
  };
  const record = (kind, reason, amount = 0) => pool.query('INSERT INTO police_records(player_id,officer_id,kind,reason,amount) VALUES($1,$2,$3,$4,$5)', [row.id, player.accountId, kind, reason, amount]);
  const tell = (text) => { if (target) live.notify(target, { type: 'system', text }); };
  const setWanted = async (level) => {
    await pool.query('UPDATE players SET wanted=$2 WHERE id=$1', [row.id, level]);
    if (target) live.notify(target, { type: 'admin', action: 'wanted', level });
  };
  const release = () => {
    cuffs.delete(`${player.serverId}:${row.id}`); player.drag = null;
    if (target) live.notify(target, { type: 'admin', action: 'cuffed', on: false });
  };

  switch (cmd) {
    case 'cuff': {
      const t = near(); cuffs.set(cuffKey(t), Date.now() + CUFF_MS);
      live.notify(t, { type: 'admin', action: 'cuffed', on: true }); tell(`${player.name} səni qandalladı.`); return `${row.username} qandallandı.`;
    }
    case 'uncuff': near(); release(); return 'Qandal açıldı.';
    case 'drag': {
      const t = near(); if (!isCuffed(t)) throw new HttpError(409, 'Əvvəlcə qandalla.');
      player.drag = player.drag === t.accountId ? null : t.accountId;
      return player.drag ? 'Şübhəlini aparırsan. Dayandırmaq: /drag ad' : 'Buraxdın.';
    }
    case 'frisk': {
      near(); const q = await pool.query('SELECT item,qty FROM player_inventory WHERE player_id=$1 AND qty>0', [row.id]);
      tell('Üstün axtarıldı.'); return q.rows.length ? q.rows.map((r) => `${r.item} x${r.qty}`).join(' · ') : 'Heç nə tapılmadı.';
    }
    case 'wanted': {
      const level = Math.trunc(num(args[1])); const reason = sanitizeChatText(args.slice(2).join(' '), 180);
      if (level < 1 || level > 5 || !reason) throw new HttpError(400, 'İstifadə: /wanted ad 1-5 səbəb');
      await setWanted(level); await record('wanted', reason); return `${row.username}: ${'★'.repeat(level)}`;
    }
    case 'clear': await setWanted(0); await record('clear', 'Axtarış ləğv edildi'); return 'Axtarış ləğv edildi.';
    case 'fine': {
      near(); const amount = Math.trunc(num(args[1])); const reason = sanitizeChatText(args.slice(2).join(' '), 180);
      if (amount < 10 || amount > 5000 || !reason) throw new HttpError(400, 'İstifadə: /fine ad 10-5000 səbəb');
      // Əvvəl nağd, qalanı bankdan; balans mənfiyə düşmür.
      await pool.query('UPDATE player_profiles SET cash=GREATEST(0,cash-$2::int),bank=GREATEST(0,bank-GREATEST(0,$2::int-cash)) WHERE player_id=$1', [row.id, amount]);
      await record('fine', reason, amount); live.notify(target, { type: 'admin', action: 'profile' });
      tell(`Cərimə: ${amount} ₼ · ${reason}`); return 'Cərimə yazıldı.';
    }
    case 'arrest': {
      const t = near();
      if (!isCuffed(t) || row.wanted < 1) throw new HttpError(409, 'Şübhəli qandallı və axtarışda olmalıdır.');
      if (!live.poiPresent(player, 'police')) throw new HttpError(400, 'Həbs üçün polis bölməsinə gətir.');
      const mins = row.wanted * 5;
      // Saxta həbslə pul yığılmasın: eyni şəxs üçün saatda bir mükafat.
      const recent = await pool.query("SELECT 1 FROM police_records WHERE player_id=$1 AND kind='arrest' AND created_at>NOW()-INTERVAL '1 hour'", [row.id]);
      const reward = recent.rowCount ? 0 : row.wanted * 150;
      await pool.query('UPDATE players SET jailed_until=NOW()+make_interval(mins => $2) WHERE id=$1', [row.id, mins]);
      await pool.query('UPDATE player_profiles SET cash=cash+$2 WHERE player_id=$1', [player.accountId, reward]);
      release(); await setWanted(0); await record('arrest', `${mins} dəqiqə`);
      t.jailedUntil = Date.now() + mins * 60_000; live.teleport(t, POIS.police.x, POIS.police.z);
      live.notify(player, { type: 'admin', action: 'profile' }); tell(`${mins} dəqiqəlik həbs edildin.`);
      return `${row.username} həbs edildi. Mükafat: ${reward} ₼`;
    }
    case 'record': {
      const q = await pool.query('SELECT kind,reason,amount FROM police_records WHERE player_id=$1 ORDER BY id DESC LIMIT 5', [row.id]);
      return q.rows.length ? q.rows.map((r) => `${r.kind}: ${r.reason}${r.amount ? ` (${r.amount} ₼)` : ''}`).join(' | ') : 'Qeyd yoxdur.';
    }
    default: throw new HttpError(404, 'Naməlum əmr.');
  }
}
