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

Apply the schema:

```bash
npm run db:migrate -w @aivg/persistence
```

That's it. Restart the suite (`npm run dev:all`) and watch for the log
line `persistence: Postgres (MVP slice)` instead of the warning about
in-memory.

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
| `npm run db:migrate -w @aivg/persistence` | Apply pending migrations |
| `npm run db:studio -w @aivg/persistence` | Drizzle Studio (browser DB UI) |

Data lives in `infra/postgres/data/` (bind mount, gitignored). To wipe
everything (factory reset):

```bash
cd infra/postgres
docker compose down
rm -rf data/
./scripts/start.sh
npm run db:migrate -w @aivg/persistence
```

## Adding a new entity to Postgres

The pattern is consistent — when an entity type starts mattering across
restarts (e.g. you start scheduling posts and need them to survive), do
the four steps:

1. **Add table** in [`packages/persistence/src/postgres/schema/index.ts`](../../packages/persistence/src/postgres/schema/index.ts) with
   the right columns + indexes. JSONB for nested objects, text for IDs.
2. **Implement the repo** alongside the existing ones in
   [`packages/persistence/src/postgres/repos/index.ts`](../../packages/persistence/src/postgres/repos/index.ts) — match the domain
   port shape exactly. Use the existing repos as templates.
3. **Wire it into the bundle**: add the new repo to
   [`packages/persistence/src/postgres/bundle.ts`](../../packages/persistence/src/postgres/bundle.ts) (overrides the in-memory
   fallback for that key).
4. **Generate + apply migration**:
   ```bash
   npm run db:generate -w @aivg/persistence
   npm run db:migrate  -w @aivg/persistence
   ```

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
npm run db:migrate -w @aivg/persistence
```

**`relation "tenants" does not exist`** — you forgot to run the
migrations. `npm run db:migrate -w @aivg/persistence`.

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
