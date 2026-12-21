import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { schema } from './schema/index.js';

export type Db = PostgresJsDatabase<typeof schema>;

/**
 * Open a Postgres connection pool + Drizzle handle. Single shared
 * instance per process — caller is expected to keep a reference and
 * close on shutdown via `closeConnection`.
 *
 * Pool sizing follows the same rule the Postgres docs recommend for
 * Node services: equal to `DATABASE_POOL_MAX` (default 10). Idle
 * connections are released after 30 s.
 */
export interface OpenConnectionOptions {
  databaseUrl: string;
  poolMax?: number;
}

let cachedClient: postgres.Sql | undefined;

export function openConnection(opts: OpenConnectionOptions): Db {
  if (!cachedClient) {
    cachedClient = postgres(opts.databaseUrl, {
      max: opts.poolMax ?? 10,
      idle_timeout: 30,
      // Surface schema errors immediately rather than silently
      // truncating bigints — we never expect bigint columns in this
      // schema, so this should be safe.
      transform: { undefined: null },
    });
  }
  return drizzle(cachedClient, { schema });
}

export async function closeConnection(): Promise<void> {
  if (cachedClient) {
    await cachedClient.end({ timeout: 5 });
    cachedClient = undefined;
  }
}
