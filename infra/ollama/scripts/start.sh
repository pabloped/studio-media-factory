#!/usr/bin/env bash
# Start the Ollama container and (on first run) pull the default model.
set -euo pipefail
cd "$(dirname "$0")/.."

DEFAULT_MODEL="${OLLAMA_DEFAULT_MODEL:-llama3.2:3b}"

if ! docker info >/dev/null 2>&1; then
  echo "[start] Docker daemon not reachable. Open Docker Desktop and retry." >&2
  exit 1
fi

echo "[start] Starting Ollama…"
docker compose up -d

echo "[start] Waiting for Ollama to be ready…"
for i in {1..30}; do
  if curl -sf http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
    echo "[start] Ollama ready: http://127.0.0.1:11434"
    break
  fi
  sleep 2
  if [ "$i" -eq 30 ]; then
    echo "[start] Container started but Ollama did not respond in 60 s." >&2
    echo "[start] Check logs:  ./scripts/logs.sh" >&2
    exit 1
  fi
done

# Pull the default model if not already present (~2 GB for 3B Q4).
if ! curl -sf http://127.0.0.1:11434/api/tags | grep -q "\"$DEFAULT_MODEL\""; then
  echo "[start] Pulling default model '$DEFAULT_MODEL' (~2 GB)…"
  docker exec aivg-ollama ollama pull "$DEFAULT_MODEL"
  echo "[start] Model ready."
else
  echo "[start] Default model '$DEFAULT_MODEL' already present."
fi

echo ""
echo "[start] Quick smoke test (one-shot generate):"
curl -sf -X POST http://127.0.0.1:11434/api/generate \
  -H 'content-type: application/json' \
  -d "{\"model\":\"$DEFAULT_MODEL\",\"prompt\":\"Say hi in 5 words.\",\"stream\":false}" \
  | head -c 200
echo ""
