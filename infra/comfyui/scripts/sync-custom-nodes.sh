#!/usr/bin/env bash
# Idempotently clone every custom node listed in manifest/custom-nodes.txt
# into infra/comfyui/custom_nodes/.
#
# Existing directories are left untouched (no `git pull`) so that local edits,
# pinned commits, and partial setups survive. To force a refresh: delete the
# directory and re-run this script.
#
# Usage:
#   ./scripts/sync-custom-nodes.sh
#
set -euo pipefail
cd "$(dirname "$0")/.."

MANIFEST="manifest/custom-nodes.txt"
DEST="custom_nodes"

if [ ! -f "$MANIFEST" ]; then
  echo "[sync-nodes] Manifest not found: $MANIFEST" >&2
  exit 1
fi

mkdir -p "$DEST"

cloned=0
skipped=0
failed=0

while IFS= read -r line || [ -n "$line" ]; do
  # Strip comments and whitespace.
  entry="${line%%#*}"
  entry="$(echo "$entry" | xargs)"
  [ -z "$entry" ] && continue

  # Optional commit pin: URL@<sha>
  url="${entry%@*}"
  ref=""
  if [[ "$entry" == *@* ]] && [[ "$entry" != *@*/* ]]; then
    # Avoid matching ssh-style git@github.com URLs (those contain @ before /).
    ref="${entry##*@}"
  else
    url="$entry"
  fi

  name="$(basename "$url" .git)"
  target="$DEST/$name"

  if [ -d "$target" ]; then
    echo "[sync-nodes] skip   $name (already present)"
    skipped=$((skipped + 1))
    continue
  fi

  echo "[sync-nodes] clone  $url -> $target"
  if git clone --depth 1 "$url" "$target" >/dev/null 2>&1; then
    if [ -n "$ref" ]; then
      # For pinned commits we need full history.
      git -C "$target" fetch --unshallow origin >/dev/null 2>&1 || true
      git -C "$target" checkout "$ref" >/dev/null 2>&1 || {
        echo "[sync-nodes]        failed to checkout $ref" >&2
        failed=$((failed + 1))
        continue
      }
    fi
    cloned=$((cloned + 1))
  else
    echo "[sync-nodes]        clone failed" >&2
    failed=$((failed + 1))
  fi
done < "$MANIFEST"

echo "[sync-nodes] done — cloned=$cloned skipped=$skipped failed=$failed"

if [ "$cloned" -gt 0 ]; then
  echo "[sync-nodes] new nodes installed; restart ComfyUI to load them:"
  echo "[sync-nodes]   docker compose restart"
fi

exit $([ "$failed" -gt 0 ] && echo 1 || echo 0)
