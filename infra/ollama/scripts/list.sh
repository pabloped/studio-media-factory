#!/usr/bin/env bash
# List models present in the local cache.
set -euo pipefail
docker exec aivg-ollama ollama list
