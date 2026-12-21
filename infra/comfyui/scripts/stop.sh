#!/usr/bin/env bash
# Stop the container without removing it. Models, output and custom_nodes
# remain in your repo workspace untouched.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose stop
echo "[stop] Container stopped. Restart with ./scripts/start.sh"
