#!/usr/bin/env bash
# Quick smoke test — sends a short prompt to the configured default
# model and prints the raw response. If this works, the suite's adapter
# will work too.
set -euo pipefail
MODEL="${OLLAMA_DEFAULT_MODEL:-llama3.2:3b}"
PROMPT="${1:-Write a 1-sentence hook for a 30-second video about morning coffee in Buenos Aires.}"

echo "[test] Model: $MODEL"
echo "[test] Prompt: $PROMPT"
echo "[test] Response:"
curl -sf -X POST http://127.0.0.1:11434/api/generate \
  -H 'content-type: application/json' \
  -d "{\"model\":\"$MODEL\",\"prompt\":$(printf '%s' "$PROMPT" | jq -Rsa .),\"stream\":false}" \
  | jq -r '.response'
