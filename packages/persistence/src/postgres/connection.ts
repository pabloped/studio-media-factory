import { fileURLToPath } from 'node:url';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { schema } from './schema/index.js';

export type Db = PostgresJsDatabase<typeof schema>;

export interface OpenConnectionOptions {
  databaseUrl: string;
  poolMax?: number;
}

/** A connection pool with its Drizzle handle, and the call that closes it. */
export interface DbHandle {
  db: Db;
  close(): Promise<void>;
}

/**
 * Open a new pool. The caller keeps the handle and closes it. Pool size is
 * `DATABASE_POOL_MAX` (default 10); idle connections are released after 30 s.
 */
export function createDb(opts: OpenConnectionOptions): DbHandle {
  const client = postgres(opts.databaseUrl, {
    max: opts.poolMax ?? 10,
    idle_timeout: 30,
    transform: { undefined: null },
    // A notice is information, such as "table already exists, skipping".
    onnotice: () => {},
  });
  return {
    db: drizzle(client, { schema }),
    close: () => client.end({ timeout: 5 }),
  };
}

const shared = new Map<string, DbHandle>();

/**
 * The pool the app shares: one per database address in this process, opened
 * on the first call. Close them on shutdown with `closeConnection`.
 */
export function openConnection(opts: OpenConnectionOptions): Db {
  let handle = shared.get(opts.databaseUrl);
  if (!handle) {
    handle = createDb(opts);
    shared.set(opts.databaseUrl, handle);
  }
  return handle.db;
}

/** Close every pool `openConnection` opened. */
export async function closeConnection(): Promise<void> {
  const handles = [...shared.values()];
  shared.clear();
  await Promise.all(handles.map((handle) => handle.close()));
}

/** The SQL files `drizzle-kit generate` writes. They are not compiled. */
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../src/postgres/migrations', import.meta.url));

/**
 * Bring the database to the schema of this version of the code: apply every
 * migration that has not been applied yet, in order. Running it again does
 * nothing. It records what it applied in the same table `drizzle-kit migrate`
 * uses, so the two can be mixed.
 */
export async function migrateDatabase(
  databaseUrl: string,
  /** Another folder of migrations. The tests use it; the app never does. */
  migrationsFolder: string = MIGRATIONS_FOLDER,
): Promise<void> {
  // Migrations run on one connection of their own.
  const client = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end({ timeout: 5 });
  }
}
