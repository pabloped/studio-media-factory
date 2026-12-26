#!/usr/bin/env bash
# Run a batch of image generations against the suite, using prompts from a
# text file (one prompt per line, # for comments, blanks ignored).
#
# Usage:
#   ./scripts/run-batch.sh                                       # data/prompts.txt, 20s sleep, ephemeral persona
#   ./scripts/run-batch.sh path/to/prompts.txt                   # custom prompts file
#   ./scripts/run-batch.sh path/to/prompts.txt 30                # custom sleep too
#   ./scripts/run-batch.sh path/to/prompts.txt 60 mara           # use existing persona "mara" (creates if not exists)
#   ./scripts/run-batch.sh path/to/prompts.txt 60 mara 2:3       # image format: 9:16 (default), 1:1, 16:9, 4:5 or 2:3
#
# Persona handle:
#   - If omitted, a fresh persona is created per run with a timestamped
#     handle. Each generation is a different person (no reference images).
#   - If provided AND the persona has a VisualIdentity registered, every
#     generation uses InstantID or IPAdapter, whichever is configured in
#     .env, and produces consistent identity. Use a longer SLEEP, because
#     each image takes longer.
#
# Negative prompt for one line:
#   Write it after " --neg " on the same line:
#     a red fox in fresh snow --neg people, text, watermark
#   It replaces the default negative prompt (COMFYUI_NEGATIVE_PROMPT or the
#   built-in one) for that image. A line without " --neg " uses the default.
#
# At the end the script lists the images of this run only. An image that is
# not ready yet is shown with the status of its job.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# The API key comes from SMF_API_KEY or from API_KEY_OPERATOR in .env.
source "$SCRIPT_DIR/lib/api-auth.sh"
require_api_key
H='content-type: application/json'
API=http://localhost:3000/api/v1
# data/ is ignored by git, so your own prompts stay out of the repository.
PROMPTS="${1:-$REPO_ROOT/data/prompts.txt}"
SLEEP="${2:-20}"
HANDLE="${3:-}"
ASPECT="${4:-9:16}"

case "$ASPECT" in
  9:16|1:1|16:9|4:5|2:3) ;;
  *)
    echo "Unknown image format: $ASPECT (use 9:16, 1:1, 16:9, 4:5 or 2:3)" >&2
    exit 1
    ;;
esac

if [ ! -f "$PROMPTS" ]; then
  echo "Prompts file not found: $PROMPTS" >&2
  echo "create one with a prompt per line, or pass its path as the first argument" >&2
  exit 1
fi

# Stop before creating a persona when the file has nothing to generate.
if ! grep -qvE '^(#|$)' "$PROMPTS"; then
  echo "No prompts found in $PROMPTS" >&2
  echo "write one prompt per line; blank lines and lines that start with # are skipped" >&2
  exit 1
fi

# Stop with a message when the app is not running.
source "$SCRIPT_DIR/lib/require-api.sh"
require_api
require_api_access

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

# Detect whether this persona has a VisualIdentity registered → its reference
# images are used for every generation. Just informational (the worker decides).
HAS_IDENTITY=$(curl -s -H "$T" "$API/personas/$PID/visual-identity" \
  | jq -r 'if .id then "yes" else "no" end' 2>/dev/null || echo "no")

echo "PID=$PID"
echo "HANDLE=$HANDLE"
echo "PROMPTS=$PROMPTS"
echo "SLEEP=$SLEEP"
echo "ASPECT=$ASPECT"
echo "VISUAL_IDENTITY=$HAS_IDENTITY"
[ "$HAS_IDENTITY" = "yes" ] && echo "  → Reference images active: each image takes longer"
echo ""

# An empty file created now. At the end, the ComfyUI files newer than it are
# the ones written during this run.
STARTED=$(mktemp)
trap 'rm -f "$STARTED"' EXIT

RUNS=()
i=0
# `|| [ -n "$prompt" ]` keeps the last line when the file does not end with a
# newline; `read` alone drops it.
while IFS= read -r prompt || [ -n "$prompt" ]; do
  [[ -z "$prompt" || "$prompt" == \#* ]] && continue
  i=$((i+1))
  # Text after the first " --neg " is the negative prompt of this line.
  negative=""
  if [[ "$prompt" == *" --neg "* ]]; then
    negative="${prompt#* --neg }"
    prompt="${prompt%% --neg *}"
  fi
  # The request carries negativePrompt only when the line has one.
  body=$(jq -n --arg pid "$PID" --arg p "$prompt" --arg a "$ASPECT" --arg n "$negative" \
    '{personaId:$pid, prompt:$p, aspect:$a, count:1}
     + (if ($n | test("\\S")) then {negativePrompt:$n} else {} end)')
  RUN=$(curl -s -X POST -H "$T" -H "$H" "$API/assets/image" -d "$body" | jq -r .pipelineRunId)
  RUNS+=("$RUN")
  printf "[%2d] %s  ← %.80s\n" "$i" "$RUN" "$prompt"
  if [ -n "$negative" ]; then printf "       --neg %.80s\n" "$negative"; fi
  sleep "$SLEEP"
done < "$PROMPTS"

echo ""
echo "All prompts sent. Images of this run (the copy the app keeps):"
# The storage folder: LOCAL_ASSET_STORAGE_PATH from this terminal or, when it
# is not exported here, from .env.
source "$SCRIPT_DIR/lib/storage-root.sh"
STORAGE_ROOT=$(storage_root)
if [ -z "$STORAGE_ROOT" ]; then
  echo "   LOCAL_ASSET_STORAGE_PATH is not set in .env, so the files cannot be listed"
fi

# One line per image that is saved. A run with no file yet gets one line with
# the status of its image job instead.
pending=0
for RUN in "${RUNS[@]}"; do
  if [ -z "$RUN" ] || [ "$RUN" = "null" ]; then
    echo "   a request was not accepted, so it has no run id"
    continue
  fi
  files=""
  if [ -n "$STORAGE_ROOT" ]; then
    files=$({ ls -lh "$STORAGE_ROOT"/tenants/*/personas/"$PID"/"$RUN"/image/*.png 2>/dev/null || true; } \
      | awk '{print "  ", $5, $9}')
  fi
  if [ -n "$files" ]; then
    echo "$files"
    continue
  fi
  status=$(curl -s -H "$T" "$API/render-jobs/$RUN" \
    | jq -r '[.stages[] | select(.stage=="image") | .status][0] // "unknown"' 2>/dev/null \
    || echo "unknown")
  if [ "$status" = "succeeded" ]; then
    echo "   $RUN  succeeded"
  else
    echo "   $RUN  not ready yet (status: $status)"
    pending=$((pending+1))
  fi
done

if [ "$pending" -gt 0 ]; then
  echo ""
  echo "$pending not ready yet. Images are made in the background. Check a run again with:"
  echo "  curl -s -H \"Authorization: Bearer \$(./scripts/api-key.sh)\" $API/render-jobs/<run id>"
fi

echo ""
echo "Files ComfyUI wrote during this run:"
{ find "$REPO_ROOT/infra/comfyui/output" -maxdepth 1 -name 'aivg_*.png' -newer "$STARTED" \
    -exec ls -lh {} + 2>/dev/null || true; } \
  | awk '{print "  ", $5, $9}'
