// Ev, pul köçürməsi, faktura, kredit və nikah əmrləri.
import { pool, withTx } from './db.js';
import { HOUSES, POIS, houseDoor } from './game-rules.js';

const offers = new Map(); // `${server}:${hədəf}` -> təklif
const HELP = '/pay ad məbləğ · /bill ad məbləğ · /marry ad · /ok · /divorce · /house list|buy N|key N ad|unkey N ad|put N məbləğ|take N məbləğ|sell N · /loan take|pay məbləğ';
const fail = (m) => { throw new Error(m); };
const money = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 && n <= 1_000_000 ? n : fail('Məbləğ düzgün deyil.'); };
const must = async (db, sql, args, message) => { const r = await db.query(sql, args); if (!r.rowCount) fail(message); return r.rows[0]; };
const debit = (db, id, n) => must(db, 'UPDATE player_profiles SET cash=cash-$2 WHERE player_id=$1 AND cash>=$2 RETURNING cash', [id, n], 'Nağd pul çatmır.');
const credit = (db, id, n) => must(db, 'UPDATE player_profiles SET cash=cash+$2 WHERE player_id=$1 RETURNING cash', [id, n], 'Profil tapılmadı.');

export async function runLifeCommand({ player: p, text, live }) {
  const [cmd, a, b, c] = text.trim().split(/\s+/);
  const name = cmd.slice(1).toLowerCase();
  if (!['life', 'pay', 'bill', 'marry', 'ok', 'divorce', 'house', 'loan'].includes(name)) return null;
  if (name === 'life') return HELP;
  if (p.downed || p.jailedUntil > Date.now()) fail('Bu vəziyyətdə mümkün deyil.');
  const me = p.accountId;
  const refresh = (q) => live.notify(q, { type: 'admin', action: 'profile' });
  const near = (user) => {
    const t = live.findByUsername(p.serverId, user);
    return t && t !== p && live.isPresent(p, t, 4) ? t : fail('Oyunçu yaxınlıqda deyil (4 m).');
  };
  const at = (poi) => live.isPresent(p, POIS[poi], POIS[poi].r + 2) || fail({ civic: 'Vətəndaş Xidmətinə get.', home: 'Evin yanına get.', bank: 'Banka get.' }[poi]);
  const transfer = async (from, to, n) => { await withTx(async (db) => { await debit(db, from.accountId, n); await credit(db, to.accountId, n); }); refresh(from); refresh(to); };

  if (name === 'pay') { const t = near(a), n = money(b); await transfer(p, t, n); live.notify(t, { type: 'system', text: `${p.username} sənə ${n} ₼ verdi.` }); return `${n} ₼ verildi.`; }
  if (name === 'bill' || name === 'marry') {
    const t = near(a), amount = name === 'bill' ? money(b) : 0;
    if (name === 'bill' && !(p.faction && p.onDuty)) fail('Fakturanı yalnız növbədəki fraksiya üzvü yaza bilər.');
    offers.set(`${p.serverId}:${t.accountId}`, { kind: name, from: me, user: p.username, amount, until: Date.now() + 60_000 });
    live.notify(t, { type: 'admin', action: 'offer', text: name === 'bill' ? `🧾 ${p.username}: ${amount} ₼ faktura` : `💍 ${p.username} sənə evlilik təklif edir` });
    return 'Təklif göndərildi.';
  }
  if (name === 'ok') {
    const key = `${p.serverId}:${me}`, o = offers.get(key);
    if (!o || o.until < Date.now()) fail('Aktiv təklif yoxdur.');
    const t = near(o.user);
    if (t.accountId !== o.from) fail('Təklif etibarsızdır.');
    offers.delete(key);
    if (o.kind === 'bill') { await transfer(p, t, o.amount); return 'Faktura ödənildi.'; }
    await withTx(async (db) => {
      for (const [x, y] of [[me, t.accountId], [t.accountId, me]]) await must(db, 'UPDATE player_profiles SET spouse_id=$2 WHERE player_id=$1 AND spouse_id IS NULL RETURNING 1', [x, y], 'Biriniz artıq evlidir.');
    });
    live.announce(p.serverId, `💒 ${p.username} və ${t.username} evləndi!`);
    return 'Təbriklər!';
  }
  if (name === 'divorce') { await must(pool, 'UPDATE player_profiles SET spouse_id=NULL WHERE (player_id=$1 AND spouse_id IS NOT NULL) OR spouse_id=$1 RETURNING 1', [me], 'Evli deyilsən.'); return 'Boşandın.'; }
  if (name === 'loan') {
    at('bank'); const n = money(b);
    if (a === 'take') {
      if (n > 5000) fail('Maksimum 5000 ₼.');
      await must(pool, 'UPDATE player_profiles SET cash=cash+$2,debt=$3 WHERE player_id=$1 AND debt=0 RETURNING 1', [me, n, Math.ceil(n * 1.1)], 'Əvvəlki krediti bağla.');
    } else if (a === 'pay') {
      await must(pool, 'UPDATE player_profiles SET cash=cash-$2,debt=debt-$2 WHERE player_id=$1 AND cash>=$2 AND debt>=$2 RETURNING 1', [me, n], 'Pul çatmır və ya məbləğ borcdan çoxdur.');
    } else fail(HELP);
    refresh(p);
    const row = await must(pool, 'SELECT debt FROM player_profiles WHERE player_id=$1', [me], 'Profil tapılmadı.');
    return `Qalan borc: ${row.debt} ₼`;
  }
  // ---------- evlər ----------
  if (a === 'list') {
    const r = await pool.query('SELECT id,owner_id FROM houses');
    return Object.entries(HOUSES).map(([id, price]) => `#${id}: ${price} ₼ ${r.rows.some((h) => String(h.id) === id) ? '(satılıb)' : '(boş)'}`).join(' · ');
  }
  const id = Number(b), price = Object.hasOwn(HOUSES, id) ? HOUSES[id] : fail(HELP);
  const atDoor = () => live.isPresent(p, houseDoor(id), 4) || fail('Evin qapısına yaxınlaş.');
  if (a === 'buy') {
    atDoor();
    await withTx(async (db) => { await must(db, 'INSERT INTO houses(id,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING 1', [id, me], 'Ev artıq satılıb.'); await debit(db, me, price); });
    refresh(p); return `Ev #${id} sənindir.`;
  }
  if (a === 'sell') {
    atDoor();
    await withTx(async (db) => { const h = await must(db, 'DELETE FROM houses WHERE id=$1 AND owner_id=$2 RETURNING stash', [id, me], 'Bu ev sənin deyil.'); await credit(db, me, Math.floor(price * 0.6) + Number(h.stash)); });
    refresh(p); return 'Ev satıldı (60%), depodakı pul qaytarıldı.';
  }
  if (a === 'key' || a === 'unkey') {
    const t = live.findByUsername(p.serverId, c) || fail('Oyunçu onlayn deyil.');
    const fn = a === 'key' ? 'array_append(array_remove(keys,$3::bigint),$3::bigint)' : 'array_remove(keys,$3::bigint)';
    await must(pool, `UPDATE houses SET keys=${fn} WHERE id=$1 AND owner_id=$2 RETURNING 1`, [id, me, t.accountId], 'Bu ev sənin deyil.');
    return a === 'key' ? 'Açar verildi.' : 'Açar alındı.';
  }
  if (a === 'put' || a === 'take') {
    atDoor(); const n = money(c);
    await withTx(async (db) => {
      if (a === 'put') await debit(db, me, n);
      await must(db, `UPDATE houses SET stash=stash${a === 'put' ? '+' : '-'}$3 WHERE id=$1 AND (owner_id=$2 OR $2=ANY(keys))${a === 'take' ? ' AND stash>=$3' : ''} RETURNING 1`, [id, me, n], 'Açarın yoxdur və ya depoda pul çatmır.');
      if (a === 'take') await credit(db, me, n);
    });
    refresh(p); return a === 'put' ? 'Depoya qoyuldu.' : 'Depodan götürüldü.';
  }
  return HELP;
}
