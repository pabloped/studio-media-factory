#!/usr/bin/env bash
# Run a batch of image generations against the suite, using prompts from a
# text file (one prompt per line, # for comments, blanks ignored).
#
# Usage:
#   ./scripts/run-batch.sh                                       # localworks/prompts.txt, 20s sleep, ephemeral persona
#   ./scripts/run-batch.sh path/to/prompts.txt                   # custom prompts file
#   ./scripts/run-batch.sh path/to/prompts.txt 30                # custom sleep too
#   ./scripts/run-batch.sh path/to/prompts.txt 60 mara           # use existing persona "mara" (creates if not exists)
#
# Persona handle:
#   - If omitted, a fresh persona is created per run with a timestamped
#     handle. Each generation is a different person (no IPAdapter).
#   - If provided AND the persona has a VisualIdentity registered, every
#     generation uses IPAdapter and produces consistent identity. Bump SLEEP
#     to ~60 because IPAdapter + refiner is ~45–55s per image.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

T='Authorization: Bearer default:admin,operator,reviewer,analyst'
H='content-type: application/json'
API=http://localhost:3000/api/v1
PROMPTS="${1:-$REPO_ROOT/localworks/prompts.txt}"
SLEEP="${2:-20}"
HANDLE="${3:-}"

if [ ! -f "$PROMPTS" ]; then
  echo "Prompts file not found: $PROMPTS" >&2
  exit 1
fi

# Resolve the persona to use:
#   - If a handle was given, look it up. Create it if it doesn't exist.
#   - If no handle was given, create a fresh ephemeral persona.
if [ -n "$HANDLE" ]; then
  PID=$(curl -s -H "$T" "$API/personas" \
    | jq -r --arg h "$HANDLE" '.items[] | select(.handle==$h) | .id')
  if [ -z "$PID" ]; then
    echo "Persona '$HANDLE' not found, creating it..."
    PID=$(curl -s -X POST -H "$T" -H "$H" "$API/personas" \
      -d "{\"handle\":\"$HANDLE\",\"displayName\":\"$HANDLE\",\"niche\":[\"batch\"]}" \
      | jq -r .id)
  else
    echo "Reusing existing persona '$HANDLE'"
  fi
else
  HANDLE="batch_$(date +%s)"
  PID=$(curl -s -X POST -H "$T" -H "$H" "$API/personas" \
    -d "{\"handle\":\"$HANDLE\",\"displayName\":\"Batch\",\"niche\":[\"outdoor\"]}" \
    | jq -r .id)
fi

if [ -z "$PID" ] || [ "$PID" = "null" ]; then
  echo "Failed to resolve persona id (handle=$HANDLE)" >&2
  exit 2
fi

# Detect whether this persona has a VisualIdentity registered → IPAdapter
# active for every generation. Just informational (the worker decides).
HAS_IDENTITY=$(curl -s -H "$T" "$API/personas/$PID/visual-identity" \
  | jq -r 'if .id then "yes" else "no" end' 2>/dev/null || echo "no")

echo "PID=$PID"
echo "HANDLE=$HANDLE"
echo "PROMPTS=$PROMPTS"
echo "SLEEP=$SLEEP"
echo "VISUAL_IDENTITY=$HAS_IDENTITY"
[ "$HAS_IDENTITY" = "yes" ] && echo "  → IPAdapter active (~45–55s per image)"
echo ""

i=0
while IFS= read -r prompt; do
  [[ -z "$prompt" || "$prompt" == \#* ]] && continue
  i=$((i+1))
  body=$(jq -n --arg pid "$PID" --arg p "$prompt" \
    '{personaId:$pid, prompt:$p, aspect:"9:16", count:1}')
  RUN=$(curl -s -X POST -H "$T" -H "$H" "$API/assets/image" -d "$body" | jq -r .pipelineRunId)
  printf "[%2d] %s  ← %.80s\n" "$i" "$RUN" "$prompt"
  sleep "$SLEEP"
done < "$PROMPTS"

echo ""
echo "Done. Outputs (suite-side, with metadata):"
ls -lh /tmp/aivg/storage/tenants/*/personas/$PID/r_*/image/*.png 2>/dev/null \
  | awk '{print "  ", $5, $9}'
echo ""
echo "Raw outputs (ComfyUI side):"
ls -lt "$REPO_ROOT/infra/comfyui/output/aivg_"*.png 2>/dev/null | head -$i \
  | awk '{print "  ", $5, $9}'
