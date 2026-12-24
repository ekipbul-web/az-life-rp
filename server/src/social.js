// SMS, bələdiyyə seçkisi, maaş və reytinq.
import { pool } from './db.js';
import { CHAT_FILTER, POIS } from './game-rules.js';

export const SALARY = 150;
export const electionWeek = (now = Date.now()) => Math.floor(now / 604_800_000);
const fail = (m) => { throw new Error(m); };
const find = async (name) => (await pool.query('SELECT id,username FROM players WHERE LOWER(username)=LOWER($1)', [name || ''])).rows[0] || fail('Oyunçu tapılmadı.');
const winner = async (week) => (await pool.query('SELECT p.id,p.username,COUNT(*)::int AS n FROM mayor_votes v JOIN players p ON p.id=v.candidate WHERE v.week=$1 GROUP BY p.id,p.username ORDER BY n DESC,p.id LIMIT 1', [week])).rows[0];

export async function runSocialCommand({ player: p, text, live }) {
  const [cmd, a, ...rest] = text.trim().split(/\s+/);
  const name = cmd.slice(1).toLowerCase(), body = rest.join(' '), me = p.accountId;
  if (name === 'sms') {
    if (p.mutedUntil > Date.now()) fail('Susdurulmusan.');
    if (!body || CHAT_FILTER.test(body)) fail('İstifadə: /sms ad mətn');
    const to = await find(a);
    await pool.query('INSERT INTO sms(from_id,to_id,body) VALUES($1,$2,$3)', [me, to.id, body]);
    const online = live.findByUsername(p.serverId, to.username);
    if (online) live.notify(online, { type: 'system', text: `📱 ${p.username}: ${body}` });
    return 'SMS göndərildi.';
  }
  if (name === 'inbox') {
    const r = await pool.query('SELECT p.username,s.body FROM sms s JOIN players p ON p.id=s.from_id WHERE s.to_id=$1 ORDER BY s.id DESC LIMIT 5', [me]);
    return r.rows.map((m) => `📱 ${m.username}: ${m.body}`).join(' | ') || 'SMS yoxdur.';
  }
  if (name === 'vote') {
    const to = await find(a);
    if (String(to.id) === me) fail('Özünə səs vermək olmaz.');
    await pool.query('INSERT INTO mayor_votes(week,voter,candidate) VALUES($1,$2,$3) ON CONFLICT (week,voter) DO UPDATE SET candidate=$3', [electionWeek(), me, to.id]);
    return `Səsin ${to.username} üçün qeydə alındı.`;
  }
  if (name === 'mayor') {
    const m = await winner(electionWeek() - 1);
    if (a === 'say') {
      if (!m || String(m.id) !== me) fail('Yalnız mer elan verə bilər.');
      if (p.mutedUntil > Date.now() || CHAT_FILTER.test(body) || !body) fail('Elan göndərilmədi.');
      live.announce(p.serverId, `🏛 Mer ${p.username}: ${body}`);
      return 'Elan verildi.';
    }
    return m ? `Mer: ${m.username} (${m.n} səs). Yeni namizədə: /vote ad` : 'Hələ mer yoxdur. Səs ver: /vote ad';
  }
  if (name === 'salary') {
    if (!p.faction || !p.onDuty) fail('Maaş yalnız növbədə olan fraksiya üzvünə verilir.');
    const r = await pool.query("UPDATE player_profiles SET cash=cash+$2,last_salary=NOW() WHERE player_id=$1 AND (last_salary IS NULL OR last_salary < NOW() - INTERVAL '1 hour') RETURNING 1", [me, SALARY]);
    if (!r.rowCount) fail('Maaşı saatda bir dəfə almaq olar.');
    live.notify(p, { type: 'admin', action: 'profile' });
    return `Maaş: +${SALARY} ₼`;
  }
  if (name === 'bail') {
    const r = await pool.query(`WITH j AS (SELECT id, CEIL(EXTRACT(EPOCH FROM (jailed_until-NOW()))/60)::int*100 AS cost FROM players WHERE id=$1 AND jailed_until>NOW() FOR UPDATE),
      paid AS (UPDATE player_profiles f SET cash=f.cash-j.cost FROM j WHERE f.player_id=j.id AND f.cash>=j.cost RETURNING j.id, j.cost)
      UPDATE players p SET jailed_until=NULL FROM paid WHERE p.id=paid.id RETURNING paid.cost`, [me]);
    if (!r.rowCount) fail('Həbsdə deyilsən və ya girov üçün pul çatmır (dəqiqəsi 100 ₼).');
    p.jailedUntil = 0;
    live.teleport(p, POIS.police.x, POIS.police.z);
    live.notify(p, { type: 'admin', action: 'profile' });
    return `Girov ödənildi: ${r.rows[0].cost} ₼`;
  }
  if (name === 'top') {
    const r = await pool.query('SELECT p.username,(f.cash::bigint+f.bank) AS total FROM player_profiles f JOIN players p ON p.id=f.player_id ORDER BY total DESC LIMIT 5');
    return r.rows.map((x, i) => `${i + 1}. ${x.username}: ${x.total} ₼`).join(' · ');
  }
  return null;
}
