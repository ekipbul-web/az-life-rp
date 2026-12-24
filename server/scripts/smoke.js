// Əmrləri real (TEST) bazada yoxlayır: TEST_DATABASE_URL=postgres://... npm run smoke
const url = process.env.TEST_DATABASE_URL;
if (!url || url === process.env.DATABASE_URL || url === process.env.AZ_DATABASE_URL) throw new Error('Ayrıca TEST_DATABASE_URL ver (canlı baza olmaz).');
process.env.AZ_DATABASE_URL = url; delete process.env.TR_DATABASE_URL;
const { pool, initSchema } = await import('../src/db.js');
const { runLifeCommand } = await import('../src/life.js');
const { runSocialCommand } = await import('../src/social.js');
const { changeVitals } = await import('../src/vitals.js');
await initSchema();

const tag = 'smk' + Date.now().toString(36);
const make = async (name) => {
  const id = String((await pool.query('INSERT INTO players(username,password_hash) VALUES($1,$2) RETURNING id', [name, 'x'])).rows[0].id);
  await pool.query('INSERT INTO player_profiles(player_id,cash) VALUES($1,100000) ON CONFLICT (player_id) DO UPDATE SET cash=100000', [id]);
  return { accountId: id, username: name, serverId: 'az1', faction: 'ems', onDuty: true, jailedUntil: 0, mutedUntil: 0 };
};
const a = await make(tag + 'a'), b = await make(tag + 'b');
const live = { findByUsername: (_, n) => [a, b].find((p) => p.username === n), isPresent: () => true, notify() {}, announce() {}, teleport() {} };
let failed = 0;
async function check(player, text) {
  const run = async () => await runLifeCommand({ player, text, live }) ?? await runSocialCommand({ player, text, live });
  try { console.log('OK  ', text, '->', await run()); } catch (error) { failed++; console.log('XƏTA', text, '->', error.message); }
}
try {
  const used = (await pool.query('SELECT id FROM houses')).rows.map((r) => r.id);
  const house = [1, 2, 3, 4, 5, 6].find((n) => !used.includes(n));
  for (const c of [`/pay ${b.username} 10`, `/bill ${b.username} 5`]) await check(a, c);
  await check(b, '/ok'); await check(a, `/marry ${b.username}`); await check(b, '/ok'); await check(a, '/divorce');
  await check(a, '/loan take 1000'); await check(a, '/loan pay 1100');
  await check(a, '/house list');
  if (house) for (const c of ['buy', `key ${house} ${b.username}`, `put ${house} 50`, `take ${house} 20`, `unkey ${house} ${b.username}`, 'sell']) await check(a, `/house ${c.includes(' ') ? c : `${c} ${house}`}`);
  for (const c of [`/sms ${b.username} salam`, '/inbox', `/vote ${b.username}`, '/mayor', '/salary', '/top']) await check(a, c);
  await pool.query("UPDATE players SET jailed_until=NOW()+INTERVAL '2 minutes' WHERE id=$1", [a.accountId]);
  await check(a, '/bail');
  await changeVitals(a.accountId, { health: 10 });
  console.log('OK   vitals');
} finally {
  const ids = [a.accountId, b.accountId];
  await pool.query('DELETE FROM houses WHERE owner_id=ANY($1::bigint[])', [ids]);
  await pool.query('DELETE FROM mayor_votes WHERE voter=ANY($1::bigint[])', [ids]);
  await pool.query('DELETE FROM players WHERE id=ANY($1::bigint[])', [ids]);
  await pool.end();
}
console.log(failed ? `${failed} əmr uğursuz oldu` : 'Hamısı keçdi');
process.exitCode = failed ? 1 : 0;
