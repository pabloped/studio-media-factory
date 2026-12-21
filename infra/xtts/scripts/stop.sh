#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose stop
echo "[stop] XTTS stopped. Speakers / model cache preserved."
