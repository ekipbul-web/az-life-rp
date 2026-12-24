import test from 'node:test';
import assert from 'node:assert';
import { runFeature } from '../src/features.js';

const rows = new Map();
const db = { async query(sql, [id, v] = []) {
  if (sql.startsWith('UPDATE player_extra')) rows.set(id, JSON.parse(v));
  if (sql.startsWith('SELECT data')) return { rows: [{ data: structuredClone(rows.get(id)) }], rowCount: 1 };
  return { rows: [{ cash: 100, bank: 0 }], rowCount: 1 };
} };
const player = { accountId: '1', serverId: 'az', username: 'a', x: 0, z: 0 };
const live = { notify() {}, list: () => [player], findByUsername: () => null, isPresent: () => true, announce() {} };
const run = (text, now) => runFeature({ player, text, live }, { pool: db, withTx: (f) => f(db), vitals: async () => {}, pois: { market: { x: 0, z: 0, r: 6 } }, filter: /xxxx/, now });

test('iş, anti-AFK, çanta', async () => {
  assert.match(await run('/fish', 1e9), /\+40/);
  await assert.rejects(run('/fish', 1e9 + 1000), /dəqiqə/);
  await assert.rejects(run('/fish', 1e9 + 70000), /30 m/);
  await run('/buy bread 2', 1e9);
  assert.match(await run('/bag', 1e9), /bread x2/);
  await run('/consume bread', 1e9);
  assert.match(await run('/bag', 1e9), /bread x1/);
  await assert.rejects(run('/buy toString', 1e9), /Əşyalar/);
  assert.equal(await run('/pay x 1', 1e9), null);
});

test('TR#1 türkcə cavab alır', async () => {
  const p = { ...player, serverId: 'tr1', accountId: '2' };
  const go = (text) => runFeature({ player: p, text, live }, { pool: db, withTx: (f) => f(db), pois: {}, filter: /xxxx/, now: 2e9 });
  assert.match(await go('/fish'), /^Balıkçı: \+40 ₼ \(seviye 1\)$/);
  await assert.rejects(go('/fish'), /Sonraki iş/);
  assert.equal(await go('/notes'), 'Not yok.');
});
