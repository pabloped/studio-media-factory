#!/usr/bin/env bash
# Start the XTTS-v2 container in the background.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
  echo "[start] Docker daemon not reachable. Open Docker Desktop and retry." >&2
  exit 1
fi

echo "[start] Building XTTS image (first run: ~10 min — installs PyTorch 2.1 cu118, TTS 0.22, DeepSpeed)…"
docker compose build

echo "[start] Starting XTTS-v2 (first run also downloads ~2 GB of model weights)…"
docker compose up -d

echo "[start] Waiting for XTTS to be ready (first run can take 5-10 min after start)…"
for i in {1..180}; do
  if curl -sf http://127.0.0.1:8020/docs >/dev/null 2>&1; then
    echo "[start] XTTS ready: http://127.0.0.1:8020"
    echo "[start] API docs:   http://127.0.0.1:8020/docs"
    exit 0
  fi
  sleep 5
done

echo "[start] Container started but XTTS did not respond in 15 min." >&2
echo "[start] Check logs:  ./scripts/logs.sh" >&2
exit 1
