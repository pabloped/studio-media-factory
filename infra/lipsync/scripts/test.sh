#!/usr/bin/env bash
# Quick smoke test. Pass an image and an audio file, get back an mp4.
#
# Usage:
#   ./scripts/test.sh <image.jpg|png> <audio.wav>
#   ./scripts/test.sh /path/to/photos/mara.jpg /path/to/audio/test.wav
set -euo pipefail

IMG="${1:?usage: $0 <image> <audio>}"
WAV="${2:?missing audio}"

[ ! -f "$IMG" ] && { echo "not found: $IMG"; exit 1; }
[ ! -f "$WAV" ] && { echo "not found: $WAV"; exit 1; }

OUT="/tmp/aivg-lipsync-test-$(date +%s).mp4"
echo "[test] POST /lipsync (sync, allow 30-90 s)…"
curl -fsS -X POST http://127.0.0.1:8021/lipsync \
  -F "image=@$IMG" \
  -F "audio=@$WAV" \
  -o "$OUT"

echo "[test] OK → $OUT"
ls -lh "$OUT"
file "$OUT"
