#!/usr/bin/env bash
# Pull a model into the local cache.
#
# Usage:
#   ./scripts/pull.sh llama3.2:3b
#   ./scripts/pull.sh qwen2.5:7b
#   ./scripts/pull.sh mistral:7b
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: $0 <model-name>" >&2
  echo "Examples:" >&2
  echo "  $0 llama3.2:3b      # 2 GB, fastest, English-strong" >&2
  echo "  $0 llama3.2:1b      # 0.8 GB, very fast, lower quality" >&2
  echo "  $0 qwen2.5:7b       # 4.5 GB, strong multilingual (incl. ES)" >&2
  echo "  $0 mistral:7b       # 4.4 GB, balanced" >&2
  exit 1
fi
docker exec aivg-ollama ollama pull "$1"
