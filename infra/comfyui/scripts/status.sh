#!/usr/bin/env bash
# Quick health snapshot: container state + GPU usage + ComfyUI HTTP check.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "=== Container ==="
docker compose ps

echo ""
echo "=== HTTP health ==="
if curl -sf http://127.0.0.1:8188/system_stats >/dev/null 2>&1; then
  echo "  OK — http://127.0.0.1:8188 responds"
else
  echo "  DOWN — ComfyUI not responding on 8188"
fi

echo ""
echo "=== GPU (host) ==="
nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu \
  --format=csv 2>/dev/null || echo "  nvidia-smi unavailable on host"

echo ""
echo "=== Container resource usage ==="
docker stats --no-stream aivg-comfyui 2>/dev/null \
  || echo "  Container not running"
