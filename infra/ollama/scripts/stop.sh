#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose stop
echo "[stop] Ollama stopped. Model cache preserved in ./data/"
