import test from 'node:test';
import assert from 'node:assert/strict';
import { electionWeek } from '../src/election-week.js';

test('election week changes every 7 days', () => {
  assert.equal(electionWeek(0), 0);
  assert.equal(electionWeek(604_800_000 * 3), 3);
  assert.equal(electionWeek(604_800_000 * 3 + 1), 3);
  assert.equal(electionWeek(604_800_000 * 4), 4);
});
