import test from 'node:test';
import assert from 'node:assert/strict';
import { decayVitals, reconcileVitals, addEffects, respawnWaitLeft, doWork, WORK_DAILY_CAP, workSpot } from '../src/game-rules.js';

const s = { health: 40, hunger: 30, thirst: 30, energy: 50, vitalsAt: 1000 };
test('client can lower but never raise vitals', () => {
  const up = reconcileVitals(s, { health: 100, hunger: 100 }, 1000);
  assert.equal(up.health, 40); assert.equal(up.hunger, 30);
  assert.equal(reconcileVitals(s, { health: 10 }, 1000).health, 10);
});
test('decay is time based and capped', () => {
  assert.equal(decayVitals(s, 101000).hunger, 25);
  assert.equal(decayVitals(s, 1e9).hunger, 15);
});
test('server effects raise and clamp', () => assert.equal(addEffects(s, { health: 100 }, 1000).health, 100));

test('downed player stays at 0 until treated; EMS extends the wait', () => {
  const d = { ...s, health: 0, downedAt: 1000 };
  assert.equal(decayVitals(d, 100000).health, 0);
  assert.equal(addEffects(d, { health: 40 }, 1000).downedAt, 0);
  assert.equal(respawnWaitLeft(1000, true, 1000), 180);
  assert.equal(respawnWaitLeft(1000, false, 21000), 0);
});

test('work: cooldown, level pay and daily cap', () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const first = doWork({}, 'fishing', now);
  assert.equal(first.pay, 14);
  assert.ok(doWork(first.skills, 'mining', now + 1000).error);
  assert.equal(doWork({ fishing: 200 }, 'fishing', now).level, 3);
  assert.ok(doWork({ day: '2026-01-01', earned: WORK_DAILY_CAP }, 'fishing', now).error);
});

test('route jobs advance through stops', () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const one = doWork({}, 'bus', now);
  assert.equal(one.next, 2);
  assert.deepEqual(workSpot(one.skills, 'bus'), { x: 0, z: -49 });
});
