#!/usr/bin/env bash
# Generate N videos from a file of TOPICS (one per line).
# Each line = one complete video (idea → script → image+voice → mp4).
#
# Usage:
#   ./scripts/batch-videos.sh                                      # data/themes.txt, persona "mara"
#   ./scripts/batch-videos.sh path/to/themes.txt                   # another file
#   ./scripts/batch-videos.sh path/to/themes.txt mara              # explicit persona
#   ./scripts/batch-videos.sh path/to/themes.txt mara 30           # gap between videos (default 10 s)
#   FACE=off ./scripts/batch-videos.sh path/to/themes.txt mara     # the persona only narrates
#
# File format (one per line, # = comment, blank lines ignored):
#   why small AI models matter
#   three tips for travelling on a budget
#   # this line is a comment
#   how vinyl records store sound
#
# Each video takes a few minutes (Ollama + ComfyUI + XTTS + composite).
# The gap runs between the end of one and the start of the next, to let the
# GPU cool down and the job queue drain.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# data/ is ignored by git, so your own topics stay out of the repository.
THEMES_FILE="${1:-$SCRIPT_DIR/../data/themes.txt}"
HANDLE="${2:-mara}"
GAP="${3:-10}"

[ ! -f "$THEMES_FILE" ] && {
  echo "not found: $THEMES_FILE" >&2
  echo "create one with a topic per line, or pass its path as the first argument" >&2
  exit 1
}

# Count the valid topics before starting
TOTAL=$(grep -cE '^[[:space:]]*[^#[:space:]]' "$THEMES_FILE" || true)
[ "$TOTAL" -eq 0 ] && { echo "the file has no valid topics"; exit 2; }

echo "==> $TOTAL videos to generate (persona: $HANDLE, file: $THEMES_FILE)"
echo ""

I=0
FAILED=0
START=$(date +%s)

while IFS= read -r theme; do
  # Skip blank lines and comments
  [[ -z "${theme// }" || "${theme}" =~ ^[[:space:]]*# ]] && continue
  I=$((I + 1))

  echo "════════════════════════════════════════════════════════════════"
  echo "[$I/$TOTAL] $theme"
  echo "════════════════════════════════════════════════════════════════"

  if "$SCRIPT_DIR/generate-video.sh" "$theme" "$HANDLE"; then
    echo "[$I/$TOTAL] OK"
  else
    echo "[$I/$TOTAL] FAILED"
    FAILED=$((FAILED + 1))
  fi

  # No gap after the last one
  if [ $I -lt $TOTAL ]; then
    echo "==> gap ${GAP}s before the next one…"
    sleep "$GAP"
  fi
done < "$THEMES_FILE"

ELAPSED=$(( $(date +%s) - START ))
echo ""
echo "════════════════════════════════════════════════════════════════"
echo "Done. $((I - FAILED))/$I videos OK ($FAILED failed) in $((ELAPSED / 60))m$((ELAPSED % 60))s"
echo "════════════════════════════════════════════════════════════════"
