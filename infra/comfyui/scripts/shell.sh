#!/usr/bin/env bash
# Open a bash shell inside the running container. Useful for debugging custom
# nodes, inspecting installed pip packages, or running ComfyUI's own scripts.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose exec comfyui bash
