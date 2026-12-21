#!/usr/bin/env bash
# Start the whisper.cpp container.
#
# First run:
#   1. Build the image (~3-5 min — system deps + whisper.cpp compile)
#   2. Download model (~1.5 GB for medium.en) into ./models/
#   3. Start the container with model bind-mounted
set -euo pipefail

cd "$(dirname "$0")/.."

MODEL="${WHISPER_MODEL:-ggml-medium.en.bin}"
MODEL_PATH="$(pwd)/models/$MODEL"

needs_download() {
  local f="$1"
  [ ! -f "$f" ] && return 0
  local size
  size=$(stat -c%s "$f" 2>/dev/null || echo 0)
  # medium.en is ~1.5 GB. Anything < 100 MB is broken.
  [ "$size" -lt 100000000 ] && return 0
  return 1
}

# --- 1. Download model if missing ---
mkdir -p "$(pwd)/models"
if needs_download "$MODEL_PATH"; then
  echo "[start] Downloading $MODEL (~1.5 GB) to ./models/"
  echo "[start] This is one-time — subsequent starts are instant."

  # Hugging Face mirror of ggerganov/whisper.cpp models.
  URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$MODEL"
  if ! curl -fL --max-time 1800 -o "$MODEL_PATH.partial" "$URL"; then
    echo "[start] FATAL: download failed."
    echo "[start] Drop the model manually into:  $MODEL_PATH"
    echo "[start] Source: https://huggingface.co/ggerganov/whisper.cpp/tree/main"
    rm -f "$MODEL_PATH.partial"
    exit 2
  fi
  mv "$MODEL_PATH.partial" "$MODEL_PATH"
  echo "[start] Downloaded $MODEL ($(stat -c%s "$MODEL_PATH" | awk '{print int($1/1024/1024)}') MB)"
fi

# --- 2. Build (idempotent — Docker reuses cache) and start ---
echo "[start] Building (first run only) and starting whisper..."
docker compose up -d --build

echo "[start] Waiting for whisper to be ready..."
for i in $(seq 1 30); do
  if curl -sSf http://127.0.0.1:8022/health >/dev/null 2>&1; then
    echo "[start] Whisper ready: http://127.0.0.1:8022"
    curl -sS http://127.0.0.1:8022/health | python3 -m json.tool || true
    exit 0
  fi
  sleep 4
done

echo "[start] Container started but whisper did not respond in 120 s."
echo "[start] Check logs:  ./scripts/logs.sh"
exit 1
