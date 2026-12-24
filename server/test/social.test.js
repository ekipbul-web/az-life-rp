import test from 'node:test';
import assert from 'node:assert/strict';
test('election week changes every 7 days', async (t) => {
  let mod;
  try { mod = await import('../src/social.js'); } catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND') return t.skip('pg quraşdırılmayıb'); throw e; }
  assert.equal(mod.electionWeek(604_800_000 * 3), 3);
});
