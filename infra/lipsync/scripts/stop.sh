#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose down
echo "[stop] Wav2Lip stopped. Image + checkpoints preserved."
