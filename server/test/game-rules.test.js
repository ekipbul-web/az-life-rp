import test from 'node:test';
import assert from 'node:assert/strict';
import { POIS, FACTION_BASE, isNearPosition, isInsideMap } from '../src/game-rules.js';

test('LSPD base matches the in-game world coordinates and has a usable interaction radius', () => {
  assert.deepEqual(FACTION_BASE.police, 'police');
  assert.deepEqual({ x: POIS.police.x, z: POIS.police.z }, { x: 62, z: 50 });
  assert.equal(isNearPosition({ x: 62, z: 50 }, POIS.police, POIS.police.r), true);
  assert.equal(isNearPosition({ x: 78, z: 50 }, POIS.police, POIS.police.r), true);
});

test('POI distance checks reject invalid positions and out-of-range players', () => {
  assert.equal(isNearPosition({ x: 100, z: 50 }, POIS.police, POIS.police.r), false);
  assert.equal(isNearPosition({ x: Number.NaN, z: 50 }, POIS.police, POIS.police.r), false);
});

test('map bounds reject positions outside the playable area', () => {
  assert.equal(isInsideMap(62, 50), true);
  assert.equal(isInsideMap(1000, 50), false);
});
