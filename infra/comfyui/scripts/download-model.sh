#!/usr/bin/env bash
# Download a model into the right ComfyUI subfolder.
#
# Usage:
#   ./scripts/download-model.sh <url> [type] [filename]
#
#   type:     checkpoints (default) | loras | vae | clip | upscale_models
#   filename: optional override; otherwise inferred from the URL
#
# Examples:
#   ./scripts/download-model.sh https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors
#   ./scripts/download-model.sh https://huggingface.co/stabilityai/sd-vae-ft-mse-original/resolve/main/vae-ft-mse-840000-ema-pruned.safetensors vae
#
# Safety rules enforced here:
#   - Only .safetensors are accepted (refuses .ckpt / .pt because they execute
#     pickle on load).
#   - The download lands in the bind-mounted volume; ComfyUI inside the
#     container picks it up without a restart.
#
set -euo pipefail
cd "$(dirname "$0")/.."

if [ $# -lt 1 ]; then
  echo "Usage: $0 <url> [type] [filename]" >&2
  echo "  type: checkpoints | loras | vae | clip | upscale_models" >&2
  exit 1
fi

URL="$1"
TYPE="${2:-checkpoints}"
FILENAME="${3:-$(basename "$URL" | sed 's/\?.*//')}"

case "$TYPE" in
  checkpoints|loras|vae|clip|upscale_models) ;;
  *) echo "[download] Unknown type '$TYPE'. Allowed: checkpoints loras vae clip upscale_models" >&2; exit 2 ;;
esac

if [[ "$FILENAME" != *.safetensors ]]; then
  echo "[download] Refusing: only .safetensors accepted (got $FILENAME)" >&2
  echo "[download] .ckpt and .pt files use pickle and can execute arbitrary code on load." >&2
  exit 3
fi

DEST_DIR="models/$TYPE"
DEST="$DEST_DIR/$FILENAME"
mkdir -p "$DEST_DIR"

if [ -f "$DEST" ]; then
  echo "[download] Already present: $DEST"
  ls -lh "$DEST"
  exit 0
fi

echo "[download] URL:  $URL"
echo "[download] Dest: $DEST"
echo ""

if command -v wget >/dev/null 2>&1; then
  wget --progress=bar:force:noscroll -O "$DEST.partial" "$URL"
elif command -v curl >/dev/null 2>&1; then
  curl -L --fail --progress-bar -o "$DEST.partial" "$URL"
else
  echo "[download] Need wget or curl installed." >&2
  exit 4
fi

mv "$DEST.partial" "$DEST"
echo ""
echo "[download] Done."
ls -lh "$DEST"
echo ""
echo "[download] SHA256:"
sha256sum "$DEST"
echo ""
echo "[download] To use in the suite, set in .env:"
echo "  COMFYUI_MODEL=$FILENAME"
echo "  COMFYUI_PROFILE=<turbo|sdxl>     # match the model family"
