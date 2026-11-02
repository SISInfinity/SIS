import pg from 'pg';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

/** Integers in COUNT(*) and bigint columns come back as numbers rather than strings. */
pg.types.setTypeParser(20, (v) => Number(v));

export function createPool(connectionString: string): Db {
  return new pg.Pool({ connectionString, max: 10 });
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
