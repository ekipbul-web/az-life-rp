import { changeVitals } from './vitals.js';
import { pool, withTx, HttpError } from './db.js';
import { num, RP_PURCHASES, POIS } from './game-rules.js';

export const MAX_STACK = 20;
const food = (key, at = 'market') => ({ price: RP_PURCHASES[key].price, at, effects: RP_PURCHASES[key].effects });
export const ITEMS = {
  water: food('water'), bread: food('bread'), sandwich: food('sandwich'), energy_drink: food('energy_drink'),
  medkit: { price: 40, at: 'hospital', effects: { health: 50 } },
  repair_kit: { price: 60, at: 'gas', effects: null }
};
export const SERVICES = {
  repair: { item: 'repair_kit', faction: 'mechanic', duty: false, label: 'təmir' },
  heal: { item: 'medkit', faction: 'ems', duty: true, label: 'müalicə' }
};
export const ITEM_COMMANDS = ['bag', 'buy', 'use', 'give', 'offer', 'accept', 'decline'];
const OFFER_MS = 30_000;
const offers = new Map(); // server:hədəf hesabı -> təklif

const count = (value) => Math.max(1, Math.min(MAX_STACK, Math.trunc(num(value, 1))));
const near = (a, b) => !a.inv && !b.inv && Math.hypot(a.x - b.x, a.z - b.z) <= 6;

async function add(db, playerId, item, qty) {
  const r = await db.query(`INSERT INTO player_inventory AS i(player_id,item,qty) VALUES($1,$2,$3)
    ON CONFLICT(player_id,item) DO UPDATE SET qty=i.qty+EXCLUDED.qty WHERE i.qty+EXCLUDED.qty<=$4`, [playerId, item, qty, MAX_STACK]);
  if (!r.rowCount) throw new HttpError(409, `Çantada ən çox ${MAX_STACK} ədəd ola bilər.`);
}
async function take(db, playerId, item, qty) {
  const r = await db.query('UPDATE player_inventory SET qty=qty-$3 WHERE player_id=$1 AND item=$2 AND qty>=$3', [playerId, item, qty]);
  if (!r.rowCount) throw new HttpError(409, `Çantanda kifayət qədər ${item} yoxdur.`);
}

export async function runItemCommand({ player, cmd, args, live }) {
  const me = player.accountId;
  const offerKey = `${player.serverId}:${me}`;
  const send = (p, action, data = {}) => live.notify(p, { type: 'admin', action, ...data });
  const spec = (key) => { if (!Object.hasOwn(ITEMS, key)) throw new HttpError(400, `Əşyalar: ${Object.keys(ITEMS).join(', ')}`); return ITEMS[key]; };
  const other = (name) => {
    const t = live.findByUsername(player.serverId, name);
    if (!t || t === player || !near(player, t)) throw new HttpError(400, 'Oyunçu yaxınlıqda deyil.');
    return t;
  };

  if (cmd === 'bag') {
    const q = await pool.query('SELECT item,qty FROM player_inventory WHERE player_id=$1 AND qty>0 ORDER BY item', [me]);
    return q.rows.length ? `🎒 ${q.rows.map((r) => `${r.item} x${r.qty}`).join(' · ')}` : '🎒 Çanta boşdur.';
  }
  if (cmd === 'buy') {
    const item = spec(args[0]); const qty = count(args[1]);
    if (!live.poiPresent(player, item.at, 2)) throw new HttpError(400, `Bu əşya üçün ${item.at} nöqtəsində olmalısan (x ${POIS[item.at].x}, z ${POIS[item.at].z}).`);
    await withTx(async (db) => {
      const r = await db.query('UPDATE player_profiles SET cash=cash-$2 WHERE player_id=$1 AND cash>=$2', [me, item.price * qty]);
      if (!r.rowCount) throw new HttpError(409, 'Nağd pulun kifayət etmir.');
      await add(db, me, args[0], qty);
    });
    send(player, 'profile'); return `${args[0]} x${qty} alındı (${item.price * qty} ₼).`;
  }
  if (cmd === 'use') {
    const item = spec(args[0]);
    if (!item.effects) throw new HttpError(400, 'Bu əşya yalnız xidmət zamanı işlədilir: /offer repair ad qiymət');
    await take(pool, me, args[0], 1);
    await changeVitals(player.accountId, item.effects); send(player, 'effects', { effects: item.effects }); return `${args[0]} istifadə edildi.`;
  }
  if (cmd === 'give') {
    const target = other(args[0]); spec(args[1]); const qty = count(args[2]);
    await withTx(async (db) => { await take(db, me, args[1], qty); await add(db, target.accountId, args[1], qty); });
    live.notify(target, { type: 'system', text: `${player.name} sənə ${args[1]} x${qty} verdi.` });
    return 'Əşya verildi.';
  }
  if (cmd === 'offer') {
    const [kind, name, raw] = args;
    const service = Object.hasOwn(SERVICES, kind) ? SERVICES[kind] : null;
    const price = Math.trunc(num(raw, -1));
    if (!service || price < 0 || price > 1000) throw new HttpError(400, 'İstifadə: /offer repair|heal ad qiymət(0-1000)');
    if (player.faction !== service.faction || (service.duty && !player.onDuty)) throw new HttpError(403, 'Bu xidmət üçün uyğun fraksiyada (növbədə) olmalısan.');
    const target = other(name);
    const key = `${player.serverId}:${target.accountId}`;
    if (offers.get(key)?.until > Date.now()) throw new HttpError(409, 'Bu oyunçunun cavabsız təklifi var.');
    offers.set(key, { kind, price, from: player.username, until: Date.now() + OFFER_MS });
    live.notify(target, { type: 'system', text: `${player.name} ${service.label} təklif edir: ${price} ₼. /accept və ya /decline (30 san).` });
    return 'Təklif göndərildi.';
  }
  const offer = offers.get(offerKey);
  offers.delete(offerKey); // bir təklif yalnız bir dəfə işlənir
  if (!offer || offer.until < Date.now()) throw new HttpError(404, 'Aktiv təklif yoxdur.');
  if (cmd === 'decline') return 'Təklif rədd edildi.';
  const provider = other(offer.from); const service = SERVICES[offer.kind];
  if (provider.faction !== service.faction || (service.duty && !provider.onDuty)) throw new HttpError(409, 'Təklif artıq etibarsızdır.');
  await withTx(async (db) => {
    const r = await db.query('UPDATE player_profiles SET cash=cash-$2 WHERE player_id=$1 AND cash>=$2', [me, offer.price]);
    if (!r.rowCount) throw new HttpError(409, 'Nağd pulun kifayət etmir.');
    await db.query('UPDATE player_profiles SET cash=cash+$2 WHERE player_id=$1', [provider.accountId, offer.price]);
    await take(db, provider.accountId, service.item, 1);
  });
  if (offer.kind !== 'repair') await changeVitals(player.accountId, { health: 100 });
  if (offer.kind !== 'repair') player.downed = false;
  send(player, offer.kind === 'repair' ? 'repair' : 'effects', offer.kind === 'repair' ? {} : { effects: { health: 100 } });
  send(player, 'profile'); send(provider, 'profile');
  live.notify(provider, { type: 'system', text: `${player.name} təklifi qəbul etdi (+${offer.price} ₼).` });
  return 'Xidmət göstərildi.';
}
