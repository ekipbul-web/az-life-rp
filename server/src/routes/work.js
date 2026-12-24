import { pool, withTx, HttpError } from '../db.js';
import { requireAuth, wrap } from '../auth.js';
import { WORK, doWork, decayVitals, workSpot } from '../game-rules.js';
import { isCuffed } from '../police.js';
import { profilePayload } from './profile.js';

export function registerWorkRoutes(app, { live }) {
  app.post('/api/work', requireAuth, wrap(async (req, res) => {
    const job = String(req.body?.job || '');
    const spot = Object.hasOwn(WORK, job) ? WORK[job] : null;
    if (!spot) throw new HttpError(400, 'Belə peşə yoxdur.');
    const me = live.get(req.serverId, req.player.sub);
    if (!me || me.car) throw new HttpError(409, 'İş yerində piyada olmalısan.');
    if (spot.drive && !(Date.now() - me.lastDrove < 90_000)) throw new HttpError(409, 'Dayanacağa maşınla gəl, sonra düş.');
    if (me.downed || isCuffed(me) || me.jailedUntil > Date.now()) throw new HttpError(409, 'Bu vəziyyətdə işləmək olmaz.');
    const out = await withTx(async (db) => {
      const q = await db.query('SELECT skills,game_state FROM player_profiles WHERE player_id=$1 FOR UPDATE', [req.player.sub]);
      if (!q.rowCount) throw new HttpError(404, 'Profil tapılmadı.');
      const at = workSpot(q.rows[0].skills, job);
      if (!live.isPresent(me, at, 6)) throw new HttpError(409, spot.stops ? `Növbəti dayanacaq: ${(q.rows[0].skills?.route?.[job] || 0) + 1}` : 'İş yerinə yaxınlaş.');
      const work = doWork(q.rows[0].skills || {}, job);
      if (work.error) throw new HttpError(429, work.error);
      const state = q.rows[0].game_state || {};
      const vitals = decayVitals(state);
      if (vitals.energy < 3) throw new HttpError(409, 'Çox yorğunsan.');
      vitals.energy -= 3;
      const r = await db.query('UPDATE player_profiles SET cash=cash+$2,skills=$3::jsonb,game_state=$4::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING *',
        [req.player.sub, work.pay, JSON.stringify(work.skills), JSON.stringify({ ...state, ...vitals })]);
      return { next: work.next, pay: work.pay, level: work.level, profile: profilePayload(r.rows[0]) };
    });
    res.json(out);
  }));
}
