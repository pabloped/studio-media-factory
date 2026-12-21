#!/usr/bin/env bash
# Interactive psql shell into the dev DB.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose exec -it postgres psql -U aivg -d aivg
