#!/usr/bin/env bash
# Generate sidecar .json files for every audio track in the music
# library that doesn't already have one. Tags are derived from the
# filename + a few sensible defaults; duration is probed with ffprobe.
#
# Re-run this any time you drop new mp3s into the library — existing
# sidecars are NOT overwritten.
#
# Usage:
#   ./scripts/init-music-sidecars.sh                    # default library
#   ./scripts/init-music-sidecars.sh /path/to/library   # custom path
set -euo pipefail

LIBRARY="${1:-${MUSIC_LIBRARY_DIR:-$(cd "$(dirname "$0")/.." && pwd)/infra/music/library}}"

[ ! -d "$LIBRARY" ] && { echo "not found: $LIBRARY" >&2; exit 1; }

echo "==> Scanning $LIBRARY"
created=0
skipped=0

while IFS= read -r -d '' audio; do
  base="${audio%.*}"
  ext="${audio##*.}"
  sidecar="${base}.json"

  if [ -f "$sidecar" ]; then
    skipped=$((skipped + 1))
    continue
  fi

  filename="$(basename "$base")"

  # Probe duration with ffprobe
  duration_raw=$(ffprobe -v error -show_entries format=duration \
    -of default=noprint_wrappers=1:nokey=1 "$audio" 2>/dev/null || echo "60")
  duration=$(printf "%.0f" "$duration_raw" 2>/dev/null || echo 60)

  # Derive tags from filename — split on -, _, ., space; lowercase;
  # drop generic noise words and pure numbers.
  # Note: dash MUST be last in the tr set to avoid being parsed as range.
  tags=$(echo "$filename" \
    | tr 'A-Z' 'a-z' \
    | tr -s '_. -' ' ' \
    | tr -s ' ' '\n' \
    | grep -vE '^[0-9]+$' \
    | grep -vwE '(music|song|audio|track|background|free|no|copyright|royalty|youtube|video|promotion|mp3|wav|the|a|an|of|for|with|and|or)' \
    | grep -vE '^.{0,1}$' \
    | sort -u \
    | jq -R . \
    | jq -s .)

  # If too few tags, augment with generic music tags so something matches
  count=$(echo "$tags" | jq 'length')
  if [ "$count" -lt 2 ]; then
    tags=$(echo "$tags" | jq '. + ["instrumental", "background"]')
  fi

  jq -n \
    --arg title "$filename" \
    --arg license "free / royalty-free (verify before commercial use)" \
    --argjson tags "$tags" \
    --argjson dur "$duration" \
    '{title: $title, license: $license, tags: $tags, durationSec: $dur}' \
    > "$sidecar"

  echo "  created: $(basename "$sidecar")  ($count tags, ${duration}s)"
  created=$((created + 1))
done < <(find "$LIBRARY" -maxdepth 1 -type f \
  \( -name "*.mp3" -o -name "*.wav" -o -name "*.m4a" -o -name "*.ogg" -o -name "*.flac" \) \
  -print0)

echo ""
echo "==> Done. Created $created sidecars; skipped $skipped existing."
echo "==> Review the .json files and edit tags for better mood matching."
echo "==> Restart the worker to pick up changes (the music library is cached)."
