# Postgres (local dev persistence)

Postgres 16 in Docker with bind-mounted data, loopback-only network, all
caps dropped. The suite reads `DATABASE_URL` from the project-root `.env`
and falls back to in-memory persistence when unset — so you can develop
without Postgres if you don't need persistence across restarts.

## Quickstart

```bash
cd infra/postgres
./scripts/start.sh              # ~10 s first run, ~3 s subsequent
```

When ready you'll see `[start] Postgres ready: postgres://aivg@localhost:5433/aivg`.

Then in the project root `.env`:

```bash
DATABASE_URL=postgres://aivg:aivg-dev-password@localhost:5433/aivg
POSTGRES_PASSWORD=aivg-dev-password
```

`start.sh` reads `POSTGRES_PASSWORD` from that file, and the password in
`DATABASE_URL` must be the same. Postgres only applies it when it first
creates the database (empty `data/`). To use another password, change both
lines before the first `start.sh`.

Restart the suite (`Ctrl+C` in `npm run dev:all`, then start again). The
suite now reads/writes Postgres instead of in-memory.

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Start container + wait for ready |
| `./scripts/stop.sh` | Stop without removing data |
| `./scripts/logs.sh` | Tail logs |
| `./scripts/psql.sh` | Interactive `psql` shell into the DB |

## Folder layout

```
infra/postgres/
├── docker-compose.yml
├── .gitignore                  # excludes ./data/
├── README.md                   # this file
├── scripts/                    # operational helpers
├── init/                       # *.sql run on first DB creation
└── data/                       # Postgres data dir (bind mount, NOT in git)
```

## Reset / cleanup

```bash
docker compose down              # remove only the container
rm -rf data/                     # WIPE all Postgres state
```

## Hardening defaults

- **Network**: `127.0.0.1:5433` on the host (mapped to 5432 inside the
  container) — never exposed to the network. Port 5433 chosen to avoid
  colliding with a native Postgres install on 5432.
- **Auth**: `scram-sha-256` (no MD5).
- **Capabilities**: all dropped except the minimal set Postgres needs to
  manage its data dir (`DAC_READ_SEARCH`, `FOWNER`, `CHOWN`,
  `SETUID`, `SETGID`).
- **`no-new-privileges:true`** blocks privilege escalation inside the container.
- **Data checksums** enabled (`--data-checksums`) to catch silent corruption.

## Path to production

The suite reads `DATABASE_URL` only — point it at any Postgres-compatible
managed service for prod:

| Service | Setup | Use case |
|---|---|---|
| **Supabase** | postgres:// from dashboard | Indie / startup, includes auth + dashboard |
| **Neon** | postgres:// from console | Serverless, scale-to-zero, great for spikes |
| **Railway** | postgres:// from variable | Simple managed, low ops |
| **AWS RDS / GCP Cloud SQL** | postgres:// from secret manager | Enterprise, full control |

The persistence implementations in
[`packages/persistence/src/postgres/`](../../packages/persistence/src/postgres/)
are vendor-agnostic — they just speak Postgres protocol.
