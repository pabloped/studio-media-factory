#!/usr/bin/env bash
# Build and start the application container.
# NEW AND NOT YET TESTED. See ../README.md.
#
# Start the model containers first (postgres, ollama, comfyui, xtts).
# Run this script again after you recreate any of them.
set -euo pipefail
cd "$(dirname "$0")/.."

REPO_DIR="$(cd ../.. && pwd)"
export AIVG_REPO_DIR="$REPO_DIR"
export AIVG_DATA_DIR="${AIVG_DATA_DIR:-$REPO_DIR/data}"
export AIVG_UID="${AIVG_UID:-$(id -u)}"
export AIVG_GID="${AIVG_GID:-$(id -g)}"
NETWORK=aivg

if ! docker info >/dev/null 2>&1; then
  echo "[start] Docker daemon not reachable. Open Docker Desktop and retry." >&2
  exit 1
fi
if [ ! -f "$REPO_DIR/.env" ]; then
  echo "[start] $REPO_DIR/.env not found. Copy .env.example to .env and fill it in." >&2
  exit 1
fi

# Create the folders here, so they belong to you and not to root.
mkdir -p "$AIVG_DATA_DIR"/{inputs,storage,exports,logs} \
  "$REPO_DIR/infra/xtts/speakers" "$REPO_DIR/infra/lipsync/output" "$REPO_DIR/infra/music/library"

docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create "$NETWORK" >/dev/null

# Put the running model containers on the shared network.
for c in aivg-postgres aivg-ollama aivg-comfyui aivg-xtts aivg-whisper aivg-lipsync; do
  if [ "$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null)" = "true" ]; then
    docker network connect "$NETWORK" "$c" 2>/dev/null || true
    echo "[start] on network: $c"
  else
    echo "[start] not running, skipped: $c"
  fi
done

COMPOSE=(docker compose --env-file "$REPO_DIR/.env")

echo "[start] Building the image…"
"${COMPOSE[@]}" build

echo "[start] Applying database migrations…"
"${COMPOSE[@]}" run --rm --no-deps app npm run db:migrate -w @aivg/persistence

echo "[start] Starting the application…"
"${COMPOSE[@]}" up -d

for i in {1..30}; do
  if curl -sf http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
    echo "[start] Ready: http://127.0.0.1:3000"
    echo "[start] Put face photos and voice samples in: $AIVG_DATA_DIR/inputs"
    echo "[start] Videos are written under:             $AIVG_DATA_DIR/storage"
    exit 0
  fi
  sleep 2
done
echo "[start] The container started but the API did not answer in 60 s." >&2
echo "[start] Check the logs:  ./scripts/logs.sh" >&2
exit 1
