import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';

const { Pool } = pg;

/** Hər oyun serveri (az1 / tr1) öz PostgreSQL bazasına malikdir. */
export const SERVER_IDS = ['az1', 'tr1'];

const serverContext = new AsyncLocalStorage();

const poolOptions = (url) => ({
  connectionString: url,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' } : undefined
});

export const pools = {};
const azUrl = process.env.AZ_DATABASE_URL || process.env.DATABASE_URL;
if (!azUrl) throw new Error('AZ_DATABASE_URL (və ya DATABASE_URL) təyin edilməlidir.');
pools.az1 = new Pool(poolOptions(azUrl));
if (process.env.TR_DATABASE_URL) pools.tr1 = new Pool(poolOptions(process.env.TR_DATABASE_URL));
for (const [id, p] of Object.entries(pools)) p.on('error', (error) => console.error(`PostgreSQL ${id} idle client error:`, error.message));

export function currentServerId() {
  return serverContext.getStore()?.serverId || 'az1';
}
export function runInServer(serverId, fn) {
  return serverContext.run({ serverId }, fn);
}
function activePool() {
  const selected = pools[currentServerId()];
  if (!selected) throw Object.assign(new Error('Bu server hələ aktiv deyil.'), { code: 'SERVER_UNAVAILABLE' });
  return selected;
}

/** Aktiv serverin bazasına yönləndirən nazik proxy. */
export const pool = {
  query: (...args) => activePool().query(...args),
  connect: (...args) => activePool().connect(...args),
  end: () => Promise.all(Object.values(pools).map((p) => p.end()))
};

/** BEGIN/COMMIT/ROLLBACK ilə təhlükəsiz tranzaksiya. `release` yalnız bir dəfə çağırılır. */
export async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export async function initSchema() {
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  for (const [id, p] of Object.entries(pools)) {
    await p.query(schema);
    for (const table of ['forum_topics','forum_events','forum_announcements','forum_notifications','forum_reports']) {
      await p.query(`UPDATE ${table} SET server_id=$1 WHERE server_id IS NULL`, [id]);
    }
    console.log(`Database schema ready for ${id}.`);
  }
}
