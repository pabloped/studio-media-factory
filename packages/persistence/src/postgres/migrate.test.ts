import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateDatabase } from './connection.js';
import { createScratchDatabase, type ScratchDatabase } from './scratch-database.js';

// Migrating a database, on a real Postgres. Needs TEST_DATABASE_URL (see
// ../contract.test.ts). CI always sets it.
const TEST_DATABASE_URL = process.env['TEST_DATABASE_URL'];
const MIGRATIONS = fileURLToPath(new URL('./migrations', import.meta.url));

interface Journal {
  entries: Array<{ idx: number; tag: string }>;
}

describe.skipIf(!TEST_DATABASE_URL)('migrateDatabase', () => {
  let scratch: ScratchDatabase;
  let sql: postgres.Sql;
  let firstTwo: string;

  const tables = async (): Promise<string[]> =>
    (
      await sql<Array<{ table_name: string }>>`
        select table_name from information_schema.tables
        where table_schema = 'public' order by table_name`
    ).map((row) => row.table_name);

  beforeAll(async () => {
    scratch = await createScratchDatabase(TEST_DATABASE_URL!, { migrate: false });
    sql = postgres(scratch.url, { max: 1, onnotice: () => {} });

    // The migrations as they were before the last one was added: what a
    // database created with an earlier version of the code has applied.
    firstTwo = mkdtempSync(join(tmpdir(), 'smf-migrations-'));
    cpSync(MIGRATIONS, firstTwo, { recursive: true });
    const journalPath = join(firstTwo, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal;
    journal.entries = journal.entries.filter((entry) => entry.idx <= 1);
    writeFileSync(journalPath, JSON.stringify(journal));
  }, 60_000);

  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await scratch.drop();
    rmSync(firstTwo, { recursive: true, force: true });
  });

  it('starts from an empty database', async () => {
    expect(await tables()).toEqual([]);
  });

  it('brings a database of an earlier version up to date and keeps its rows', async () => {
    await migrateDatabase(scratch.url, firstTwo);
    const before = await tables();
    expect(before).toEqual(
      expect.arrayContaining(['tenants', 'personas', 'assets', 'scripts', 'render_jobs']),
    );
    expect(before).not.toContain('audit_log');
    await sql`insert into tenants (id, name, status, created_at)
              values ('t_old', 'default', 'active', '2026-01-01T00:00:00.000Z')`;

    await migrateDatabase(scratch.url);

    const after = await tables();
    expect(after).toEqual(
      expect.arrayContaining([
        ...before,
        'audit_log',
        'cost_records',
        'model_calls',
        'prompt_templates',
        'prompt_versions',
        'review_tasks',
        'publishing_schedules',
      ]),
    );
    expect(after).toEqual(expect.arrayContaining(['agent_runs', 'agent_steps']));
    expect(after).toHaveLength(27);
    expect(await sql`select id from tenants`).toEqual([{ id: 't_old' }]);
  });

  it('does nothing when it runs again', async () => {
    const applied = async (): Promise<number> =>
      Number((await sql`select count(*) as n from drizzle.__drizzle_migrations`)[0]!['n']);
    const before = await applied();
    await migrateDatabase(scratch.url);
    await migrateDatabase(scratch.url);
    expect(await applied()).toBe(before);
    expect(before).toBe(4);
  });

  it('enforces one active version for each prompt template', async () => {
    await sql`insert into prompt_templates (id, name, category, description, created_at)
              values ('pt_1', 'scripts.generate', 'scripts', 'd', '2026-01-01')`;
    const version = (id: string, number: string) => sql`
      insert into prompt_versions
        (id, template_id, version, status, user_template, variable_schema, test_cases, hash, created_at)
      values (${id}, 'pt_1', ${number}, 'active', 't', '{}', '[]', 'h', '2026-01-01')`;
    await version('pv_1', '1.0.0');
    await expect(version('pv_2', '1.1.0')).rejects.toThrow(/prompt_versions_active_ux/);
    await expect(version('pv_3', '1.0.0')).rejects.toThrow(/unique/i);
  });
});
