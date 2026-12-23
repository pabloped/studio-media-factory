#!/usr/bin/env bash
# Build (if needed) and start the ComfyUI container in the background.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
  echo "[start] Docker daemon not reachable. Open Docker Desktop and retry." >&2
  exit 1
fi

# Create the bind-mount folders as the current user. If one is missing when
# the container starts, Docker creates it owned by root, and then neither
# sync-models.sh nor ComfyUI (which runs as UID 1000) can write to it.
mkdir -p models custom_nodes output input user

echo "[start] Building image (first run takes ~5–10 min for PyTorch + InsightFace)…"
docker compose build

echo "[start] Syncing custom nodes from manifest…"
./scripts/sync-custom-nodes.sh

echo "[start] Starting container…"
docker compose up -d

echo "[start] Waiting for ComfyUI to be ready…"
for i in {1..60}; do
  if curl -sf http://127.0.0.1:8188/system_stats >/dev/null 2>&1; then
    echo "[start] ComfyUI ready: http://127.0.0.1:8188"
    exit 0
  fi
  sleep 2
done

echo "[start] Container started but ComfyUI did not respond in 120s." >&2
echo "[start] Check logs:  ./scripts/logs.sh" >&2
exit 1
