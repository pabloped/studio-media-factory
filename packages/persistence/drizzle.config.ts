import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config } from 'drizzle-kit';

/**
 * drizzle-kit config — used by `drizzle-kit generate` and `migrate`.
 *
 * Run from this package directory:
 *   npx drizzle-kit generate    # diff schema vs migrations, write SQL
 *   npx drizzle-kit migrate     # apply pending migrations to DATABASE_URL
 *   npx drizzle-kit studio      # browse the DB in a browser UI
 *
 * drizzle-kit doesn't auto-load `.env` — load the project root one here
 * so `DATABASE_URL` is picked up from the same env file the suite reads.
 */
loadProjectEnv();

export default {
  schema: './src/postgres/schema/index.ts',
  out: './src/postgres/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    // Default port 5433 to avoid colliding with a native Postgres on
    // 5432 (see infra/postgres/docker-compose.yml).
    url: process.env['DATABASE_URL'] ?? 'postgres://aivg:aivg-dev-password@localhost:5433/aivg',
  },
  // Use single-statement migrations for clarity in PR review.
  breakpoints: true,
  // Verbose so we see each generated SQL statement during dev.
  verbose: true,
  strict: true,
} satisfies Config;

/**
 * Minimal `.env` loader — drizzle-kit doesn't bring `dotenv`, and we
 * don't want to add a runtime dep just for this. Reads the project root
 * `.env` (two levels up from this package) and copies vars into
 * `process.env` without overriding anything already set.
 *
 * Supports `KEY=value`, `KEY="value with spaces"`, and `# comments`. No
 * variable expansion. Suite-side config still uses Zod-validated
 * `loadConfig()` — this loader is only for drizzle-kit's needs.
 */
function loadProjectEnv(): void {
  const envPath = resolve(__dirname, '../../.env');
  if (!existsSync(envPath)) return;
  const contents = readFileSync(envPath, 'utf8');
  for (const rawLine of contents.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (!key || process.env[key] !== undefined) continue;
    let value = rawValue ?? '';
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
