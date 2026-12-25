# Postgres persistence (local dev → cloud)

The suite has a hybrid persistence model:

- **`DATABASE_URL` unset** → 100% in-memory (default; state lost on restart).
- **`DATABASE_URL` set** → Postgres for the MVP slice (5 tables that need
  to survive restart); other 18 entity types remain in-memory until
  ported on demand.

## Quickstart (local Postgres in Docker)

```bash
cd infra/postgres
./scripts/start.sh             # ~10 s first run
```

When ready you'll see `[start] Postgres ready: postgres://aivg@localhost:5433/aivg`.

Add to your project root `.env`:

```bash
DATABASE_URL=postgres://aivg:aivg-dev-password@localhost:5433/aivg
POSTGRES_PASSWORD=aivg-dev-password
```

> Port **5433** (not 5432) — chosen to avoid colliding with a native
> Postgres install that may already be listening on 5432. Inside the
> container Postgres still listens on 5432; the host mapping is what
> changes.

That's it. Start the suite (`npm run dev:all`) and watch for the log lines
`persistence: Postgres` and `persistence: database schema is up to date`
instead of the warning about in-memory.

The suite brings the database to the schema of the code each time it starts:
it creates the tables on an empty database and applies the migrations that
are new after an update. Nothing has to be run by hand. To apply migrations
yourself instead, set `DATABASE_AUTO_MIGRATE=false` and run
`npm run db:migrate -w @aivg/persistence` before you start the suite.

## What's in the MVP slice

The Postgres-backed entities are the ones that need to survive across
suite restarts for the user to keep working with a virtual persona:

| Table | Why it's persistent |
|---|---|
| `tenants` | The default tenant is auto-seeded; persona handles are scoped to it. |
| `personas` | Mara, her handle, niche, status. Without this you re-create her on every restart. |
| `visual_identities` | Her face/body reference image set with role tags. The whole InstantID pipeline reads this. |
| `voice_profiles` | Her cloned voice (XTTS speaker name + language + tuning). Without this every restart re-uploads the same WAV. |
| `assets` | Generated images / audio / video (metadata + storage path). Lets the review workflow reach generations from prior sessions. |

Everything else (render jobs, content ideas, scripts, review tasks,
publishing, analytics, audit log, etc.) still runs through the in-memory
implementations. That's intentional: each gets ported when its data
becomes restart-critical for the user's flow. The pattern is established
in [`packages/persistence/src/postgres/repos/index.ts`](../../packages/persistence/src/postgres/repos/index.ts) — adding a
new repo is mostly mechanical.

## Day-to-day operations

| Command | What it does |
|---|---|
| `cd infra/postgres && ./scripts/start.sh` | Start Postgres (idempotent) |
| `cd infra/postgres && ./scripts/stop.sh` | Stop, keep data |
| `cd infra/postgres && ./scripts/logs.sh` | Tail logs |
| `cd infra/postgres && ./scripts/psql.sh` | Interactive `psql` shell into the dev DB |
| `npm run db:generate -w @aivg/persistence` | Generate a new migration from schema diff |
| `npm run db:migrate -w @aivg/persistence` | Apply pending migrations by hand. The suite does it when it starts, unless `DATABASE_AUTO_MIGRATE=false` |
| `npm run db:studio -w @aivg/persistence` | Drizzle Studio (browser DB UI) |

Data lives in `infra/postgres/data/` (bind mount, gitignored). To wipe
everything (factory reset):

```bash
cd infra/postgres
docker compose down
rm -rf data/
./scripts/start.sh
```

The suite creates the tables again when it starts.

## Adding a new entity to Postgres

Every record is in Postgres. A new kind of record takes five steps:

1. **Add table** in [`packages/persistence/src/postgres/schema/index.ts`](../../packages/persistence/src/postgres/schema/index.ts) with
   the right columns + indexes. JSONB for nested objects, text for IDs.
2. **Implement the repo** alongside the existing ones in
   [`packages/persistence/src/postgres/repos/records.ts`](../../packages/persistence/src/postgres/repos/records.ts) — match the domain
   port shape exactly. Use the existing repos as templates. Add the
   in-memory version too, in
   [`packages/persistence/src/in-memory/bundle.ts`](../../packages/persistence/src/in-memory/bundle.ts).
3. **Wire it into the bundle**: add the new repo to the list that
   `createPostgresRecordRepos` returns.
4. **Generate the migration** and commit it. The suite applies it when it
   starts:
   ```bash
   npm run db:generate -w @aivg/persistence
   ```
5. **Test both versions** with the same tests, in
   [`packages/persistence/src/contract.test.ts`](../../packages/persistence/src/contract.test.ts).

No business logic changes; the workers and routes read from the same
domain port and don't know which backend is behind it.

## Schema management

Migrations live in [`packages/persistence/src/postgres/migrations/`](../../packages/persistence/src/postgres/migrations/) and
are committed to git. Drizzle generates them by diffing the TypeScript
schema against the prior migration meta. You **never hand-write
migrations** unless you need to do something Drizzle can't express
(custom types, complex partial indexes, etc.) — in which case add an
SQL file alongside the generated ones.

To preview SQL without applying:

```bash
npm run db:generate -w @aivg/persistence
cat packages/persistence/src/postgres/migrations/0001_<name>.sql
```

## Tests against Postgres

See also [Tests](../testing/README.md). The repository tests run twice with the same cases: in memory, and against a
real Postgres. The Postgres half needs a server to run on:

```bash
TEST_DATABASE_URL=postgres://aivg:aivg-dev-password@localhost:5433/postgres npm test
```

Each test file creates its own database on that server, named
`smf_scratch_<random>`, and drops it when it ends. The database of the suite
is never touched. Without the variable only the in-memory half runs; CI always
sets it, and fails if it is missing.

## Troubleshooting

**`Cannot connect to Postgres at localhost:5433`** — the app could not
reach the database when it started, and it stops with this message. Start
Postgres and start the app again:

```bash
infra/postgres/scripts/start.sh
```

If Docker has only just started, give the container a few seconds. The
address in the message comes from `DATABASE_URL` in `.env`.

**`password authentication failed for user "aivg"`** — the password in
`DATABASE_URL` doesn't match the one Postgres was initialized with. The
password is set on FIRST start from `POSTGRES_PASSWORD` and burned into
the `data/` dir. To change it:

```bash
cd infra/postgres
docker compose down
rm -rf data/        # wipes everything
# update POSTGRES_PASSWORD in your .env
./scripts/start.sh
```

**`relation "tenants" does not exist`** — the tables were not created.
This happens only with `DATABASE_AUTO_MIGRATE=false`: run
`npm run db:migrate -w @aivg/persistence`, or remove the setting.

**Suite logs "persistence: in-memory only" despite `DATABASE_URL` being
set** — the env var didn't reach the suite. If using `npm run dev:all`,
make sure `DATABASE_URL` is in the project root `.env` (the script reads
from there via `node --env-file`).

**`password authentication failed for user "aivg"` from drizzle-kit**
— most common cause: there's a native Postgres bound to 5432 on your
host AND your `DATABASE_URL` still says `:5432`. drizzle-kit ends up
talking to the wrong server. Fix: ensure `DATABASE_URL` uses port
**5433** (the host mapping for our container). The default in
[`packages/persistence/drizzle.config.ts`](../../packages/persistence/drizzle.config.ts)
is already 5433.

**`pg_isready` succeeds but Drizzle migrate fails with timeout** — port
collision on a non-default port. Change the port mapping in
[`infra/postgres/docker-compose.yml`](../../infra/postgres/docker-compose.yml).

## Path to production

The suite reads `DATABASE_URL` only — point it at any Postgres-compatible
managed service:

| Service | When |
|---|---|
| **Supabase** | Indie / startup, includes auth + dashboard, generous free tier |
| **Neon** | Serverless, scale-to-zero, great for spiky workloads |
| **Railway / Render** | Simple managed Postgres, $5/mo |
| **AWS RDS / GCP Cloud SQL** | Enterprise, full control, requires VPC config |

The Postgres repo implementations are vendor-agnostic — they speak plain
Postgres protocol. Migrations apply identically.

For multi-tenant prod you'll want to also:

1. Wire `POSTGRES_PASSWORD` from your secret manager (currently env var).
2. Add `DATABASE_SSL=true` and configure CA bundle if your provider
   requires SSL.
3. Tune `DATABASE_POOL_MAX` to match the provider's connection limit.
4. Add Postgres readiness to `GET /readyz` (currently only ComfyUI +
   storage are health-checked there).
