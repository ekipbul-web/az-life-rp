import { pool, withTx } from './db.js';
import { addEffects } from './game-rules.js';

/** Serverdə can/aclıq artırmağın yeganə yolu. change: effekt obyekti və ya (state) => patch */
export function changeVitals(playerId, change) {
  return withTx(async (db) => {
    const q = await db.query('SELECT game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE', [playerId]);
    if (!q.rowCount) return null;
    const state = q.rows[0].game_state || {};
    const patch = typeof change === 'function' ? change(state) : addEffects(state, change);
    if (patch) await db.query('UPDATE player_profiles SET game_state=$2::jsonb WHERE player_id=$1', [playerId, JSON.stringify({ ...state, ...patch })]);
    return patch;
  });
}
