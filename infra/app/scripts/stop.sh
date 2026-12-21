#!/usr/bin/env bash
# Stop the application container. Data in data/ is kept.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO_DIR="$(cd ../.. && pwd)"
export AIVG_REPO_DIR="$REPO_DIR" AIVG_DATA_DIR="${AIVG_DATA_DIR:-$REPO_DIR/data}"
docker compose --env-file "$REPO_DIR/.env" down
