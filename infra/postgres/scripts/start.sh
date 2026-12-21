#!/usr/bin/env bash
# Start the Postgres container in the background.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
  echo "[start] Docker daemon not reachable. Open Docker Desktop and retry." >&2
  exit 1
fi

echo "[start] Starting Postgres…"
docker compose up -d

echo "[start] Waiting for Postgres to be ready…"
for i in {1..30}; do
  if docker compose exec -T postgres pg_isready -U aivg -d aivg >/dev/null 2>&1; then
    echo "[start] Postgres ready: postgres://aivg@localhost:5432/aivg"
    exit 0
  fi
  sleep 1
done

echo "[start] Container started but Postgres did not respond in 30s." >&2
echo "[start] Check logs:  ./scripts/logs.sh" >&2
exit 1
