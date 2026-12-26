#!/usr/bin/env bash
# Run the full pipeline from a JSON spec file. The spec contains the
# WHOLE script (narration + per-shot prompts + duration + aspect +
# useIdentity flag) — no LLM, no Ollama, no defaults from me. The
# operator wrote every word and every imagePrompt.
#
# Usage:
#   ./scripts/run-from-spec.sh <spec.json>
#
# Example specs in scripts/specs/. Run:
#   ./scripts/run-from-spec.sh scripts/specs/example-tech-en.json
#   ./scripts/run-from-spec.sh my-video.json
#
# Spec format (see scripts/specs/example-*.json):
#   {
#     "personaHandle": "tech-narrator",
#     "durationTargetSec": 180,
#     "ideaTitle": "Why Rust is taking over backend",
#     "ideaSummary": "...",
#     "ideaThemes": ["rust", "backend"],
#     "structure": {
#       "hook": "...",
#       "beats": ["...", "..."],
#       "cta": "...",
#       "aspect": "16:9",
#       "useIdentity": false,
#       "shots": [
#         {"order": 0, "imagePrompt": "...", "durationSec": 8},
#         ...
#       ]
#     }
#   }
set -euo pipefail

SPEC="${1:?usage: $0 <spec.json>}"

[ ! -f "$SPEC" ] && { echo "not found: $SPEC" >&2; exit 1; }
jq -e . "$SPEC" >/dev/null || { echo "invalid JSON: $SPEC" >&2; exit 2; }

# The API key comes from SMF_API_KEY or from API_KEY_OPERATOR in .env.
source "$(cd "$(dirname "$0")" && pwd)/lib/api-auth.sh"
require_api_key
# For the hint printed when a persona is missing.
source "$(cd "$(dirname "$0")" && pwd)/lib/require-api.sh"
H='content-type: application/json'
API=http://localhost:3000/api/v1

# Quick sanity on the spec — fields the import endpoint requires.
# The three text fields must not be empty either: the API refuses an empty one.
jq -e '([.personaHandle, .ideaTitle, .ideaSummary] | all(type == "string" and length > 0)) and .durationTargetSec and .structure.hook and .structure.beats and .structure.cta' \
  "$SPEC" >/dev/null \
  || { echo "spec missing required fields (personaHandle, durationTargetSec, ideaTitle, ideaSummary, structure.hook/beats/cta)" >&2; exit 3; }

PERSONA_HANDLE=$(jq -r .personaHandle "$SPEC")
SHOT_COUNT=$(jq -r '.structure.shots | length' "$SPEC")
ASPECT=$(jq -r '.structure.aspect // "9:16"' "$SPEC")
# `// true` would also replace an explicit false, so test for null.
USE_IDENTITY=$(jq -r '.structure.useIdentity | if . == null then true else . end' "$SPEC")
DURATION=$(jq -r .durationTargetSec "$SPEC")

echo "==> Spec: $SPEC"
echo "    persona=$PERSONA_HANDLE  duration=${DURATION}s  shots=$SHOT_COUNT  aspect=$ASPECT  useIdentity=$USE_IDENTITY"

# 1. Import script directly (no LLM). Capture HTTP status + body so a
#    404/500/network-error doesn't silently kill the script via set -e.
echo "==> POST /scripts/import"
TMP_BODY=$(mktemp)
HTTP_CODE=$(curl -s -o "$TMP_BODY" -w '%{http_code}' \
  -X POST -H "$T" -H "$H" "$API/scripts/import" -d @"$SPEC" || echo "000")

if [ "$HTTP_CODE" = "000" ]; then
  echo "ERROR: could not reach $API (network/connection refused)" >&2
  echo "→ Is the API running? Try: npm run dev:all" >&2
  rm -f "$TMP_BODY"
  exit 4
fi

if [ "$HTTP_CODE" != "201" ] && [ "$HTTP_CODE" != "200" ]; then
  echo "ERROR: /scripts/import returned HTTP $HTTP_CODE" >&2
  echo "Response body:" >&2
  cat "$TMP_BODY" | jq . 2>/dev/null || cat "$TMP_BODY"
  echo "" >&2

  # Distinguish "endpoint not found" (API outdated) from "persona not found"
  # (data missing). The first needs a server restart; the second needs
  # ./scripts/create-persona.sh.
  BODY_DETAIL=$(jq -r '.detail // ""' "$TMP_BODY" 2>/dev/null)
  if [ "$HTTP_CODE" = "401" ]; then
    echo "→ The app refused the API key." >&2
    echo "  It reads the keys when it starts: restart it after changing .env." >&2
  fi
  if [ "$HTTP_CODE" = "404" ]; then
    if echo "$BODY_DETAIL" | grep -qi "persona not found"; then
      MISSING_HANDLE=$(jq -r .personaHandle "$SPEC")
      echo "→ The persona '$MISSING_HANDLE' does not exist in the database." >&2
      echo "  Create it once (face + voice required) with:" >&2
      echo "    ./scripts/create-persona.sh $MISSING_HANDLE \"<displayName>\" <face.jpg> <voice.wav> [niche...]" >&2
      echo "  Or pick an existing persona — list them:" >&2
      echo "    curl -s -H \"Authorization: Bearer \$(./scripts/api-key.sh)\" http://localhost:3000/api/v1/personas | jq '.items[].handle'" >&2
      missing_persona_hint
    else
      echo "→ HTTP 404 from /scripts/import suggests the API is running OLD code." >&2
      echo "  Restart it: Ctrl+C in the dev:all terminal, then 'npm run dev:all'." >&2
    fi
  fi
  rm -f "$TMP_BODY"
  exit 5
fi

SID=$(jq -r '.scriptId // empty' "$TMP_BODY")
rm -f "$TMP_BODY"
if [ -z "$SID" ]; then
  echo "ERROR: import returned 2xx but no scriptId in body" >&2
  exit 6
fi
echo "    SID=$SID"

# Show what got imported so the operator can sanity-check
curl -s -H "$T" "$API/scripts/$SID" \
  | jq '{hook: .structure.hook, beatsCount: (.structure.beats | length), cta: .structure.cta, shotCount: (.structure.shots | length // 0), aspect: .structure.aspect, useIdentity: .structure.useIdentity}'

# 2. Approve + render-job
curl -s -X POST -H "$T" "$API/scripts/$SID/approve" >/dev/null

echo "==> POST /render-jobs"
RID=$(curl -s -X POST -H "$T" -H "$H" "$API/render-jobs" \
  -d "{\"scriptId\":\"$SID\",\"deliverables\":[\"short_video\"]}" | jq -r .pipelineRunId)
[ -z "$RID" ] || [ "$RID" = "null" ] && { echo "render-job creation failed"; exit 5; }
echo "    RID=$RID"

# 3. Poll. Image worker generates 1 image per shot — that's the bulk
#    of the time. SDXL+InstantID = ~75s per shot on 8GB VRAM.
TOTAL_MIN=$(( SHOT_COUNT * 2 + 5 ))   # rough budget: 2 min/shot + 5 min buffer
TOTAL_ITER=$(( TOTAL_MIN * 4 ))        # 15s polling
echo "==> Waiting for stages (max ${TOTAL_MIN} min, polling 15s)…"
for i in $(seq 1 "$TOTAL_ITER"); do
  STAGES=$(curl -s -H "$T" "$API/render-jobs/$RID" \
    | jq -c '.stages | map({stage,status})')
  printf "[%3d/%d] %s\n" "$i" "$TOTAL_ITER" "$STAGES"

  SUB_STATUS=$(echo "$STAGES" | jq -r '.[] | select(.stage=="subtitle") | .status' | head -1)
  COMP_STATUS=$(echo "$STAGES" | jq -r '.[] | select(.stage=="composite") | .status' | head -1)
  FINAL_STAGE="subtitle"; FINAL_STATUS="$SUB_STATUS"
  if [ -z "$SUB_STATUS" ]; then
    FINAL_STAGE="composite"; FINAL_STATUS="$COMP_STATUS"
  fi

  [ "$FINAL_STATUS" = "succeeded" ] && { echo "==> $FINAL_STAGE OK"; break; }
  if [ "$FINAL_STATUS" = "failed" ] || [ "$FINAL_STATUS" = "dead_letter" ]; then
    echo "==> $FINAL_STAGE $FINAL_STATUS"
    break
  fi
  sleep 15
done

# 4. Output
echo "==> Generated assets:"
curl -s -H "$T" "$API/assets?pipelineRunId=$RID" \
  | jq '.items[] | {type, stage, status, vendor: .source.vendor, shotIndex: .metadata.shotIndex, storagePath}'

# Find the mp4 in the storage folder: LOCAL_ASSET_STORAGE_PATH from this
# terminal or, when it is not exported here, from .env.
source "$(cd "$(dirname "$0")" && pwd)/lib/storage-root.sh"
STORAGE_ROOT=$(storage_root)

MP4=""
if [ -n "$STORAGE_ROOT" ]; then
  MP4=$(find "$STORAGE_ROOT" -path "*/$RID/subtitle/sub_*.mp4" 2>/dev/null | head -1 || true)
  if [ -z "$MP4" ]; then
    MP4=$(find "$STORAGE_ROOT" -path "*/$RID/composite/cmp_*.mp4" 2>/dev/null | head -1 || true)
  fi
fi

if [ -n "$MP4" ]; then
  echo ""
  echo "==> Video ready:"
  ls -lh "$MP4"
  file "$MP4"
elif [ -z "$STORAGE_ROOT" ]; then
  echo "==> LOCAL_ASSET_STORAGE_PATH is not set in .env, so the mp4 cannot be located" >&2
  exit 6
else
  echo "==> mp4 not found in $STORAGE_ROOT" >&2
  exit 6
fi
