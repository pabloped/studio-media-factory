#!/usr/bin/env bash
# Quick smoke test of /transcribe.
# Usage: ./scripts/test.sh <wav-file>
set -euo pipefail

WAV="${1:?usage: $0 <wav-file>}"
[ ! -f "$WAV" ] && { echo "not found: $WAV"; exit 1; }

echo "[test] POST /transcribe (allow 30-90 s for long audio)..."
curl -fsS -X POST http://127.0.0.1:8022/transcribe \
  -F "audio=@$WAV" \
  | jq '{language, model, words_count: (.words | length), first_5_words: (.words[0:5])}'
