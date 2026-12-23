#!/usr/bin/env bash
# Register a voice clone by uploading a reference WAV to XTTS.
# Usage: ./scripts/upload-voice.sh <voice-name> <path-to-wav>
#
# The WAV should be:
#   - 10-30 seconds of clean speech (single speaker)
#   - Mono, 22050 Hz preferred (XTTS resamples if needed)
#   - No background noise / music
#   - WAV format (not MP3)
#
# After upload the voice is referenced by `<voice-name>` in synthesis calls.
set -euo pipefail

if [ $# -ne 2 ]; then
  echo "Usage: $0 <voice-name> <path-to-wav>" >&2
  echo "Example: $0 mara /path/to/voices/mara_sample.wav" >&2
  exit 1
fi

NAME="$1"
WAV="$2"

if [ ! -f "$WAV" ]; then
  echo "[upload-voice] File not found: $WAV" >&2
  exit 2
fi

# Quick sanity: WAV file?
if ! file "$WAV" | grep -qi 'WAVE audio'; then
  echo "[upload-voice] Not a WAV file: $WAV" >&2
  echo "[upload-voice] Convert MP3 → WAV with: ffmpeg -i input.mp3 -ar 22050 -ac 1 output.wav" >&2
  exit 3
fi

echo "[upload-voice] Uploading $WAV as voice '$NAME'…"
RESP=$(curl -sf -X POST http://127.0.0.1:8020/upload_speaker \
  -F "voice_name=$NAME" \
  -F "file=@$WAV")

echo "[upload-voice] Done. Response: $RESP"
echo ""
echo "[upload-voice] Verify the voice is registered:"
curl -sf http://127.0.0.1:8020/speakers
echo ""
