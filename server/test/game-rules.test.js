import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUsername, isMovementPlausible, isNearPosition, missionPayout } from '../src/game-rules.js';
test('username normalization trims and lowercases',()=>assert.equal(normalizeUsername(' Ali_123 '),'ali_123'));
test('movement validation blocks teleporting',()=>{
 assert.equal(isMovementPlausible({x:0,z:0},{x:8,z:0},1,10),true);
 assert.equal(isMovementPlausible({x:0,z:0},{x:25,z:0},1,10),false);
});
test('mission proximity is calculated from server position',()=>{
 assert.equal(isNearPosition({x:2,z:3},{x:0,z:0},4),true);
 assert.equal(isNearPosition({x:5,z:0},{x:0,z:0},4),false);
});
test('third mission includes bonus payout',()=>{
 assert.equal(missionPayout(0),100);assert.equal(missionPayout(2),250);
});
