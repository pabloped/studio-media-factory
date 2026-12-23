#!/usr/bin/env bash
# Start the Postgres container in the background.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
  echo "[start] Docker daemon not reachable. Open Docker Desktop and retry." >&2
  exit 1
fi

# Take POSTGRES_PASSWORD from the .env at the root of the repository, so the
# container and DATABASE_URL get the password from the same file. A value
# already exported in the terminal takes priority. Postgres only uses the
# password when it creates the database (empty ./data); changing it later
# has no effect.
ROOT_ENV="../../.env"
if [ -z "${POSTGRES_PASSWORD:-}" ] && [ -f "$ROOT_ENV" ]; then
  ENV_PASSWORD=$(sed -n 's/^POSTGRES_PASSWORD=//p' "$ROOT_ENV" | tail -n 1 \
    | sed -e 's/\r$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/")
  if [ -n "$ENV_PASSWORD" ]; then
    export POSTGRES_PASSWORD="$ENV_PASSWORD"
  fi
fi

echo "[start] Starting Postgres…"
docker compose up -d

echo "[start] Waiting for Postgres to be ready…"
for i in {1..30}; do
  if docker compose exec -T postgres pg_isready -U aivg -d aivg >/dev/null 2>&1; then
    # Ask Docker for the published host port, so this message always matches
    # docker-compose.yml. Prints e.g. "127.0.0.1:5433"; keep what follows the colon.
    HOST_PORT=$(docker compose port postgres 5432 2>/dev/null | sed 's/.*://')
    echo "[start] Postgres ready: postgres://aivg@localhost:${HOST_PORT:-5433}/aivg"
    exit 0
  fi
  sleep 1
done

echo "[start] Container started but Postgres did not respond in 30s." >&2
echo "[start] Check logs:  ./scripts/logs.sh" >&2
exit 1
