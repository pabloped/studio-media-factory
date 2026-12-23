#!/usr/bin/env bash
# Idempotently download every model listed in manifest/models.tsv into
# infra/comfyui/models/<subfolder>/.
#
# Your own list: if data/models.tsv exists at the repository root, its
# models are downloaded too. Same format. data/ is ignored by git, so that
# list stays out of the repository.
#
# Existing files are skipped — never overwritten. To force a refresh:
# delete the file and re-run this script.
#
# Manifest format (TAB-separated):
#   subfolder<TAB>filename<TAB>url
#
# Safety:
#   - .safetensors are always allowed.
#   - .bin / .pth / .pt only allowed when listed in a manifest
#     (operator vetted them by adding the line). The ad-hoc
#     `download-model.sh` still refuses them.
#
# Usage:
#   ./scripts/sync-models.sh             # download everything missing
#   ./scripts/sync-models.sh --dry-run   # list what would be downloaded
#
set -euo pipefail
cd "$(dirname "$0")/.."

MANIFEST="manifest/models.tsv"
LOCAL_MANIFEST="../../data/models.tsv"
DRY_RUN=0

if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

if [ ! -f "$MANIFEST" ]; then
  echo "[sync-models] Manifest not found: $MANIFEST" >&2
  exit 1
fi

if ! command -v wget >/dev/null 2>&1 && ! command -v curl >/dev/null 2>&1; then
  echo "[sync-models] Need wget or curl installed." >&2
  exit 2
fi

MANIFESTS=("$MANIFEST")
if [ -f "$LOCAL_MANIFEST" ]; then
  MANIFESTS+=("$LOCAL_MANIFEST")
  echo "[sync-models] also reading your own list: data/models.tsv"
fi

# Print every manifest, with a line break after each one so that a file
# without a final newline does not join the next file's first line.
all_manifests() {
  local m
  for m in "${MANIFESTS[@]}"; do
    cat "$m"
    echo
  done
}

downloaded=0
skipped=0
failed=0

while IFS=$'\t' read -r subfolder filename url || [ -n "${subfolder:-}" ]; do
  # Strip comments (line starts with #) and skip blanks.
  case "${subfolder:-}" in
    ''|'#'*) continue ;;
  esac

  # Defensive: a line missing tabs falls into subfolder only.
  if [ -z "${filename:-}" ] || [ -z "${url:-}" ]; then
    echo "[sync-models] WARN  malformed line (need subfolder<TAB>filename<TAB>url): $subfolder" >&2
    continue
  fi

  case "$filename" in
    *.safetensors|*.bin|*.pth|*.pt|*.onnx) ;;
    *)
      echo "[sync-models] WARN  unsupported extension, skipping: $filename" >&2
      continue
      ;;
  esac

  dest_dir="models/$subfolder"
  dest="$dest_dir/$filename"

  if [ -f "$dest" ]; then
    skipped=$((skipped + 1))
    echo "[sync-models] skip   $dest"
    continue
  fi

  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[sync-models] would  $dest  <-  $url"
    continue
  fi

  mkdir -p "$dest_dir"
  echo "[sync-models] fetch  $dest"
  echo "[sync-models]        url: $url"

  if command -v wget >/dev/null 2>&1; then
    if wget --progress=bar:force:noscroll -O "$dest.partial" "$url"; then
      mv "$dest.partial" "$dest"
      downloaded=$((downloaded + 1))
      echo "[sync-models]        sha256: $(sha256sum "$dest" | awk '{print $1}')"
    else
      rm -f "$dest.partial"
      failed=$((failed + 1))
      echo "[sync-models]        FAILED" >&2
    fi
  else
    if curl -L --fail --progress-bar -o "$dest.partial" "$url"; then
      mv "$dest.partial" "$dest"
      downloaded=$((downloaded + 1))
      echo "[sync-models]        sha256: $(sha256sum "$dest" | awk '{print $1}')"
    else
      rm -f "$dest.partial"
      failed=$((failed + 1))
      echo "[sync-models]        FAILED" >&2
    fi
  fi
done < <(all_manifests)

echo "[sync-models] done — downloaded=$downloaded skipped=$skipped failed=$failed"
exit $([ "$failed" -gt 0 ] && echo 1 || echo 0)
