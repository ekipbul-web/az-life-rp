import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_FILTER } from '../src/game-rules.js';

process.env.AZ_DATABASE_URL ||= 'postgres://test@localhost/test';
const { canUseTool } = await import('../src/admin-tools.js');

test('admin tools respect rank', () => {
  assert.equal(canUseTool('player', 'god'), false);
  assert.equal(canUseTool('Admin Assistent', 'givemoney'), false);
  assert.equal(canUseTool('Project Management', 'givemoney'), true);
});
test('chat filter handles non-ASCII letters', () => {
  assert.equal(CHAT_FILTER.test('sən qəhbə'), true);
  assert.equal(CHAT_FILTER.test('klassik'), false);
});
