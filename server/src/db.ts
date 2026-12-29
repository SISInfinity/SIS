import pg from 'pg';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

/** Integers in COUNT(*) and bigint columns come back as numbers rather than strings. */
pg.types.setTypeParser(20, (v) => Number(v));

/**
 * Connection pool. Hosted databases such as Neon suspend when idle and close every connection;
 * without the error listener below, a closed idle connection would crash the API. The pool drops
 * the broken connection and opens a fresh one for the next query.
 */
export function createPool(connectionString: string): Db {
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000, // close idle connections before the database does
    connectionTimeoutMillis: 20_000, // allow for a suspended database waking up
    keepAlive: true,
  });
  pool.on('error', (e) => console.warn(`Database connection closed (${e.message}); it will reconnect on the next query.`));
  return pool;
}

/** Runs `fn` inside a transaction, rolling back if it throws. */
export async function tx<T>(db: Db, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
