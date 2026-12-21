#!/usr/bin/env bash
# Start the Wav2Lip lipsync container.
#
# First run:
#   1. Build the image (~3-5 min — Python deps, no model download)
#   2. Download model checkpoints (~440 MB) to ./checkpoints/ on the host
#   3. Start the container, which sees the checkpoints via bind mount
set -euo pipefail

cd "$(dirname "$0")/.."

CKPT_DIR="$(pwd)/checkpoints"
WAV2LIP_PTH="$CKPT_DIR/wav2lip_gan.pth"
S3FD_PTH="$CKPT_DIR/s3fd.pth"

# --- 1. Download checkpoints (idempotent — skips if already present) ---
mkdir -p "$CKPT_DIR"

# Quick sanity check: a real .pth is at least 5 MB. If a previous run
# saved an HTML error page (a few KB), redo the download.
needs_download() {
  local f="$1"
  [ ! -f "$f" ] && return 0
  local size
  size=$(stat -c%s "$f" 2>/dev/null || echo 0)
  [ "$size" -lt 5000000 ] && return 0
  return 1
}

# Tries each URL until one returns a file > 5 MB. Mirrors and Google
# Drive direct-download links rot constantly for Wav2Lip, so we keep
# a couple as backup.
download_with_fallbacks() {
  local target="$1"; shift
  for url in "$@"; do
    echo "[start] Trying $url"
    if curl -fsSL --max-time 600 -o "$target.partial" "$url"; then
      local size
      size=$(stat -c%s "$target.partial" 2>/dev/null || echo 0)
      if [ "$size" -gt 5000000 ]; then
        mv "$target.partial" "$target"
        echo "[start] Downloaded $target ($((size / 1024 / 1024)) MB)"
        return 0
      else
        echo "[start]   too small ($size bytes), trying next…"
      fi
    fi
    rm -f "$target.partial"
  done
  return 1
}

if needs_download "$WAV2LIP_PTH"; then
  echo "[start] Downloading wav2lip_gan.pth (~436 MB) to ./checkpoints/"
  if ! download_with_fallbacks "$WAV2LIP_PTH" \
    "https://huggingface.co/numz/wav2lip_studio/resolve/main/Wav2lip/wav2lip_gan.pth" \
    "https://huggingface.co/spaces/Manmay/sad-talker/resolve/main/checkpoints/wav2lip_gan.pth" \
    "https://github.com/anothermartz/Easy-Wav2Lip/releases/download/v8.3/wav2lip_gan.pth"
  then
    echo "[start] FATAL: every mirror for wav2lip_gan.pth failed."
    echo "[start] Drop the file manually into:  $WAV2LIP_PTH"
    echo "[start] Sources:"
    echo "[start]   - https://github.com/Rudrabha/Wav2Lip#getting-the-weights"
    echo "[start]   - https://huggingface.co/numz/wav2lip_studio/tree/main/Wav2lip"
    exit 2
  fi
fi

if needs_download "$S3FD_PTH"; then
  echo "[start] Downloading s3fd.pth (~85 MB) to ./checkpoints/"
  if ! download_with_fallbacks "$S3FD_PTH" \
    "https://huggingface.co/numz/wav2lip_studio/resolve/main/Wav2lip/s3fd.pth" \
    "https://www.adrianbulat.com/downloads/python-fan/s3fd-619a316812.pth" \
    "https://huggingface.co/spaces/Manmay/sad-talker/resolve/main/checkpoints/s3fd-619a316812.pth"
  then
    echo "[start] FATAL: every mirror for s3fd.pth failed."
    echo "[start] Drop the file manually into:  $S3FD_PTH"
    exit 2
  fi
fi

# --- 2. Build (idempotent — Docker reuses cache) and start ---
echo "[start] Building (first run only) and starting Wav2Lip…"
docker compose up -d --build

# --- 3. Copy s3fd.pth into the right place inside the container ---
# The face detector expects it at a path that's NOT bind-mounted, so
# we copy it in after the container starts. Idempotent.
echo "[start] Installing s3fd.pth inside the container…"
docker cp "$S3FD_PTH" aivg-lipsync:/app/Wav2Lip/face_detection/detection/sfd/s3fd.pth

echo "[start] Waiting for Wav2Lip to be ready…"
for i in $(seq 1 30); do
  if curl -sSf http://127.0.0.1:8021/health >/dev/null 2>&1; then
    echo "[start] Wav2Lip ready: http://127.0.0.1:8021"
    curl -sS http://127.0.0.1:8021/health | python3 -m json.tool || true
    exit 0
  fi
  sleep 4
done

echo "[start] Container started but Wav2Lip did not respond in 120 s."
echo "[start] Check logs:  ./scripts/logs.sh"
exit 1
