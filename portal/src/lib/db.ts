import "server-only";
import { Pool, types, type PoolClient, type QueryResultRow } from "pg";

// Calendar dates stay as YYYY-MM-DD strings (no timezone shifts); bigint values used here fit in a JS number.
types.setTypeParser(1082, (v) => v);
types.setTypeParser(20, (v) => Number(v));

const g = globalThis as unknown as { k2nPool?: Pool };

function getPool(): Pool {
  if (!g.k2nPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not configured");
    g.k2nPool = new Pool({ connectionString: url, max: 10 });
  }
  return g.k2nPool;
}

export type Db = PoolClient;

/**
 * Runs `fn` in a single transaction bound to the acting user. The user id is
 * what the database access policies evaluate; with `null` no row is readable.
 */
export async function tx<T>(userId: string | null, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.user_id', $1, true)", [userId ?? ""]);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Queries that are valid before a user context exists (session lookup, rate limits). */
export async function sys<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await getPool().query<T>(sql, params)).rows;
}

export async function q<T extends QueryResultRow = Record<string, unknown>>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

export async function one<T extends QueryResultRow = Record<string, unknown>>(db: Db, sql: string, params: unknown[] = []): Promise<T | null> {
  return (await db.query<T>(sql, params)).rows[0] ?? null;
}
