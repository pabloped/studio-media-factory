#!/usr/bin/env bash
# Tail container logs. Ctrl+C to detach (does NOT stop the container).
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose logs -f --tail=200
