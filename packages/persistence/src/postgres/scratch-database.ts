import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { migrateDatabase } from './connection.js';

export interface ScratchDatabase {
  /** The address of the new, migrated database. */
  url: string;
  /** Drop the database, closing whatever is still connected to it. */
  drop(): Promise<void>;
}

/**
 * Create a new empty database on the server of `adminUrl`, bring it to the
 * current schema unless `migrate` is false, and return its address. Each test file gets its own, so
 * tests never see the rows of another file. The name is random and starts
 * with `smf_scratch_`.
 */
export async function createScratchDatabase(
  adminUrl: string,
  options: { migrate?: boolean } = {},
): Promise<ScratchDatabase> {
  const name = `smf_scratch_${randomBytes(6).toString('hex')}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end({ timeout: 5 });
  }

  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const url = target.toString();
  if (options.migrate !== false) await migrateDatabase(url);

  return {
    url,
    async drop() {
      const client = postgres(adminUrl, { max: 1, onnotice: () => {} });
      try {
        await client.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await client.end({ timeout: 5 });
      }
    },
  };
}
