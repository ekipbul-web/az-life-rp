// V15: 50 əmr. Bütün pul və əşya əməliyyatları serverdə, tranzaksiya daxilində.
import { toTr } from './features-tr.js';
const fail = (m) => { throw new Error(m); };
const int = (v, max = 100000) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 && n <= max ? n : fail('Say/məbləğ düzgün deyil.'); };
export const JOBS = { fish: ['Balıqçı', 40], mine: ['Mədənçi', 55], wood: ['Odunçu', 45], farm: ['Fermer', 40], courier: ['Kuryer', 50], taxi: ['Taksi', 55], bus: ['Avtobus', 60], truck: ['Tır', 75], news: ['Jurnalist', 45], clean: ['Təmizlik', 35] };
export const ITEMS = { bread: [10, { hunger: 25 }], water: [8, { thirst: 30 }], kebab: [30, { hunger: 60 }], tea: [5, { thirst: 10, energy: 10 }], coffee: [15, { energy: 30 }], medkit: [120, { health: 50 }] };
const ACH = { 'İlk iş': (d) => d.total >= 1, '50 iş': (d) => d.total >= 50, '200 iş': (d) => d.total >= 200, 'Ustad (səviyyə 5)': (d) => Object.values(d.xp).some((x) => x >= 80) };
const level = (xp = 0) => Math.min(10, 1 + Math.floor(xp / 20));
const fresh = (d) => ({ inv: {}, xp: {}, total: 0, blocked: [], contacts: [], notes: [], bio: '', ...d });
const calls = { police: ['911', 'police'], ems: ['103', 'ems'] };

async function load(db, id, lock = '') {
  await db.query('INSERT INTO player_extra(player_id) VALUES($1) ON CONFLICT DO NOTHING', [id]);
  return fresh((await db.query(`SELECT data FROM player_extra WHERE player_id=$1${lock}`, [id])).rows[0]?.data);
}
const save = (db, id, d) => db.query('UPDATE player_extra SET data=$2::jsonb WHERE player_id=$1', [id, JSON.stringify(d)]);
const money = async (db, sql, args, m = 'Pul çatmır.') => { const r = await db.query(sql, args); if (!r.rowCount) fail(m); return r.rows[0]; };
const pay = (db, id, n) => money(db, 'UPDATE player_profiles SET cash=cash+$2 WHERE player_id=$1 RETURNING cash', [id, n], 'Profil tapılmadı.');
const take = (db, id, n) => money(db, 'UPDATE player_profiles SET cash=cash-$2 WHERE player_id=$1 AND cash>=$2 RETURNING cash', [id, n]);

export async function runFeature({ player: p, text, live }, deps) {
  if (p.serverId !== 'tr1') return run({ player: p, text, live }, deps);
  const cmd = text.trim().split(/\s+/)[0].slice(1).toLowerCase();
  const notify = (q, m) => live.notify(q, m.type === 'system' ? { ...m, text: toTr(m.text) } : m);
  try {
    const out = await run({ player: p, text, live: Object.assign(Object.create(live), { notify }) }, deps);
    return out === null ? null : toTr(out, cmd);
  } catch (error) { throw new Error(toTr(error.message)); }
}

async function run({ player: p, text, live }, { pool, withTx, vitals, pois, filter, now = Date.now() }) {
  const [raw, a, ...rest] = text.trim().split(/\s+/);
  const cmd = raw.slice(1).toLowerCase(), body = rest.join(' '), me = p.accountId;
  const edit = (fn, id = me) => withTx(async (db) => { const d = await load(db, id, ' FOR UPDATE'); const out = await fn(d, db); await save(db, id, d); return out; });
  const read = () => load(pool, me);
  const active = () => (p.downed || p.jailedUntil > now) && fail('Bu vəziyyətdə mümkün deyil.');
  const online = (name) => live.findByUsername(p.serverId, name || '') || fail('Oyunçu onlayn deyil.');
  const near = (name) => { const t = online(name); return t !== p && live.isPresent(p, t, 4) ? t : fail('Oyunçu yaxında deyil (4 m).'); };
  const clean = (s) => (s && s.length <= 120 && !filter.test(s) ? s : fail('Mətn boşdur, uzundur və ya qaydalara uyğun deyil.'));
  const speak = () => p.mutedUntil > now && fail('Susdurulmusan.');
  const tell = (t, msg) => live.notify(t, { type: 'system', text: msg });
  const refresh = (q = p) => live.notify(q, { type: 'admin', action: 'profile' });
  const item = (k) => (Object.hasOwn(ITEMS, k || '') ? ITEMS[k] : fail(`Əşyalar: ${Object.keys(ITEMS).join(', ')}`));
  const all = () => live.list(p.serverId);
  const notBlocked = async (t) => (await load(pool, t.accountId)).blocked.includes(p.username.toLowerCase()) && fail('Bu oyunçu səni bloklayıb.');

  if (Object.hasOwn(JOBS, cmd)) { // 1-10
    active();
    const [title, base] = JOBS[cmd];
    const out = await edit(async (d, db) => {
      if (now - (d.last || 0) < 60000) fail('Növbəti iş üçün 1 dəqiqə gözlə.');
      if (d.pos && Math.hypot(p.x - d.pos[0], p.z - d.pos[1]) < 30) fail('Başqa yerə get (ən az 30 m).');
      const day = Math.floor(now / 864e5);
      if (d.day !== day) Object.assign(d, { day, today: 0, claimed: false });
      if (d.today >= 40) fail('Gündəlik iş limiti doldu (40).');
      const gain = base + (level(d.xp[cmd]) - 1) * 5;
      d.last = now; d.pos = [p.x, p.z]; d.xp[cmd] = (d.xp[cmd] || 0) + 1; d.total++; d.today++;
      await pay(db, me, gain);
      return `${title}: +${gain} ₼ (səviyyə ${level(d.xp[cmd])})`;
    });
    refresh(); return out;
  }
  switch (cmd) {
    case 'skills': { const d = await read(); return Object.entries(JOBS).map(([k, [t]]) => `${t} ${level(d.xp[k])}`).join(' · '); }
    case 'achievements': { const d = await read(); return Object.entries(ACH).map(([n, ok]) => `${ok(d) ? '✅' : '⬜'} ${n}`).join(' · '); }
    case 'quest': { const out = await edit(async (d, db) => {
      if (d.day !== Math.floor(now / 864e5) || d.today < 5) return 'Gündəlik tapşırıq: bu gün 5 iş gör, sonra /quest (+200 ₼).';
      if (d.claimed) return 'Bugünkü mükafat alınıb.';
      d.claimed = true; await pay(db, me, 200); return 'Tapşırıq tamamlandı: +200 ₼';
    }); refresh(); return out; }
    case 'bal': { const r = await money(pool, 'SELECT cash,bank FROM player_profiles WHERE player_id=$1', [me], 'Profil tapılmadı.'); return `Nağd: ${r.cash} ₼ · Bank: ${r.bank} ₼`; }
    case 'dep': case 'wd': {
      active(); if (!live.isPresent(p, pois.bank, pois.bank.r + 2)) fail('Banka get (/gps bank).');
      const n = int(a), [from, to] = cmd === 'dep' ? ['cash', 'bank'] : ['bank', 'cash'];
      await money(pool, `UPDATE player_profiles SET ${from}=${from}-$2, ${to}=${to}+$2 WHERE player_id=$1 AND ${from}>=$2 RETURNING 1`, [me, n]);
      refresh(); return `${n} ₼ köçürüldü.`;
    }
    case 'transfer': {
      active(); const t = online(a), n = int(body); if (t === p) fail('Özünə olmaz.');
      await withTx(async (db) => {
        await money(db, 'UPDATE player_profiles SET bank=bank-$2 WHERE player_id=$1 AND bank>=$2 RETURNING 1', [me, n], 'Bankda pul çatmır.');
        await money(db, 'UPDATE player_profiles SET bank=bank+$2 WHERE player_id=$1 RETURNING 1', [t.accountId, n]);
      });
      refresh(); refresh(t); tell(t, `🏦 ${p.username}: +${n} ₼`); return `${n} ₼ göndərildi.`;
    }
    case 'shop': return Object.entries(ITEMS).map(([k, [price]]) => `${k} ${price} ₼`).join(' · ');
    case 'buy': case 'sell': {
      active(); const [price] = item(a), n = int(body || 1, 20);
      if (!live.isPresent(p, pois.market, pois.market.r + 2)) fail('Marketə get (/gps market).');
      await edit(async (d, db) => {
        const have = d.inv[a] || 0;
        if (cmd === 'buy') { if (have + n > 50) fail('Maksimum 50.'); await take(db, me, price * n); d.inv[a] = have + n; }
        else { if (have < n) fail('Kifayət qədər yoxdur.'); d.inv[a] = have - n; await pay(db, me, Math.floor(price / 2) * n); }
      });
      refresh(); return `${cmd === 'buy' ? 'Alındı' : 'Satıldı'}: ${a} x${n}`;
    }
    case 'bag': { const d = await read(); return Object.entries(d.inv).filter(([, n]) => n > 0).map(([k, n]) => `${k} x${n}`).join(' · ') || 'Çanta boşdur.'; }
    case 'consume': {
      active(); const [, effect] = item(a);
      await edit((d) => { if (!(d.inv[a] > 0)) fail('Çantada yoxdur.'); d.inv[a]--; });
      await vitals(me, effect); refresh(); return `İstifadə edildi: ${a}`;
    }
    case 'give': {
      active(); const t = near(a), [k, q] = rest; item(k); const n = int(q || 1, 20);
      await withTx(async (db) => {
        const rows = new Map();
        for (const id of [me, t.accountId].sort()) rows.set(id, await load(db, id, ' FOR UPDATE'));
        const s = rows.get(me), r = rows.get(t.accountId);
        if ((s.inv[k] || 0) < n || (r.inv[k] || 0) + n > 50) fail('Verilə bilməz.');
        s.inv[k] -= n; r.inv[k] = (r.inv[k] || 0) + n;
        for (const [id, d] of rows) await save(db, id, d);
      });
      tell(t, `🎁 ${p.username}: ${k} x${n}`); return 'Verildi.';
    }
    case 'bio': { const s = clean([a, body].join(' ').trim()); await edit((d) => { d.bio = s; }); return 'Bio saxlanıldı.'; }
    case 'whois': { const t = online(a), d = await load(pool, t.accountId); return `${t.username}: ${d.bio || 'bio yoxdur'} · ${d.total} iş`; }
    case 'contact': { const t = online(a); await edit((d) => { d.contacts = [...new Set([...d.contacts, t.username])].slice(-30); }); return 'Kontakt əlavə edildi.'; }
    case 'contacts': return (await read()).contacts.join(', ') || 'Kontakt yoxdur.';
    case 'block': case 'unblock': {
      const name = (a || fail('Ad yaz.')).toLowerCase();
      await edit((d) => { d.blocked = d.blocked.filter((x) => x !== name); if (cmd === 'block') d.blocked = [...d.blocked, name].slice(-50); });
      return cmd === 'block' ? 'Bloklandı.' : 'Blokdan çıxarıldı.';
    }
    case 'sms': { if (a && live.findByUsername(p.serverId, a)) await notBlocked(online(a)); return null; }
    case 'w': { speak(); const t = online(a), s = clean(body); await notBlocked(t); tell(t, `✉ ${p.username}: ${s}`); return `✉ → ${t.username}: ${s}`; }
    case 'note': { const s = clean([a, body].join(' ').trim()); await edit((d) => { d.notes = [...d.notes, s].slice(-5); }); return 'Qeyd saxlanıldı.'; }
    case 'notes': return (await read()).notes.join(' | ') || 'Qeyd yoxdur.';
    case '911': case '103': {
      speak(); const [num, faction] = cmd === '911' ? calls.police : calls.ems, s = clean([a, body].join(' ').trim());
      const team = all().filter((q) => q.faction === faction && q.onDuty);
      team.forEach((q) => tell(q, `🚨 ${num} ${p.username} (${Math.round(p.x)}, ${Math.round(p.z)}): ${s}`));
      return team.length ? 'Çağırış göndərildi.' : 'Hazırda növbədə heç kim yoxdur.';
    }
    case 'r': {
      speak(); if (!p.faction || !p.onDuty) fail('Ratsiya yalnız növbədə.');
      const s = clean([a, body].join(' ').trim());
      all().filter((q) => q.faction === p.faction && q.onDuty && q !== p).forEach((q) => tell(q, `📻 ${p.username}: ${s}`));
      return `📻 ${s}`;
    }
    case 'ad': {
      speak(); const s = clean([a, body].join(' ').trim());
      if (now - (p.lastAd || 0) < 60000) fail('Dəqiqədə 1 elan.');
      await take(pool, me, 50); p.lastAd = now; refresh(); live.announce(p.serverId, `📢 ${p.username}: ${s}`); return 'Elan verildi (50 ₼).';
    }
    case 'online': return `Onlayn (${all().length}): ${all().map((q) => q.username).join(', ')}`;
    case 'near': return all().filter((q) => q !== p && live.isPresent(p, q, 30)).map((q) => `${q.username} ${Math.round(Math.hypot(q.x - p.x, q.z - p.z))} m`).join(' · ') || 'Yaxında heç kim yoxdur.';
    case 'gps': {
      const t = Object.hasOwn(pois, a || '') ? pois[a] : fail(`Yerlər: ${Object.keys(pois).join(', ')}`);
      return `📍 ${a}: (${t.x}, ${t.z}) · ${Math.round(Math.hypot(t.x - p.x, t.z - p.z))} m`;
    }
    case 'loc': return `Mövqe: ${Math.round(p.x)}, ${Math.round(p.z)}`;
    case 'greet': case 'showid': { const t = near(a); tell(t, cmd === 'greet' ? `🤝 ${p.username} səninlə salamlaşdı.` : `🪪 Şəxsiyyət: ${p.name} (${p.username})`); return 'Edildi.'; }
    case 'coin': return `🪙 ${Math.random() < 0.5 ? 'Üz' : 'Arxa'}`;
    case 'rich': { const r = await pool.query('SELECT p.username,(f.cash+f.bank) AS n FROM player_profiles f JOIN players p ON p.id=f.player_id ORDER BY n DESC LIMIT 5'); return r.rows.map((x, i) => `${i + 1}. ${x.username} ${x.n} ₼`).join(' · '); }
    case 'workers': { const r = await pool.query("SELECT p.username,COALESCE((e.data->>'total')::int,0) AS n FROM player_extra e JOIN players p ON p.id=e.player_id ORDER BY n DESC LIMIT 5"); return r.rows.map((x, i) => `${i + 1}. ${x.username} ${x.n}`).join(' · ') || 'Hələ yoxdur.'; }
    case 'uncontact': { await edit((d) => { d.contacts = d.contacts.filter((x) => x.toLowerCase() !== String(a).toLowerCase()); }); return 'Kontakt silindi.'; }
    case 'clearnotes': { await edit((d) => { d.notes = []; }); return 'Qeydlər silindi.'; }
    case 'blocklist': return (await read()).blocked.join(', ') || 'Siyahı boşdur.';
    case 'taxicall': case 'mechcall': {
      speak(); if (now - (p.lastCall || 0) < 30000) fail('30 saniyə gözlə.');
      p.lastCall = now;
      const msg = `📞 ${p.username} ${cmd === 'taxicall' ? 'taksi' : 'mexanik'} çağırır: (${Math.round(p.x)}, ${Math.round(p.z)})`;
      all().filter((q) => q !== p).forEach((q) => tell(q, msg));
      return 'Çağırış göndərildi.';
    }
    default: return null;
  }
}
