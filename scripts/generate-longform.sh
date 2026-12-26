#!/usr/bin/env bash
# Generate a long-form (multi-shot) video.
#
# Difference vs scripts/generate-video.sh:
#   - Sends format=long_form to /scripts so the script worker uses the
#     multi-shot template (hook/beats/cta + N visual shots + musicMood)
#   - Image worker generates ONE image per shot (not 1 total)
#   - Composite worker stitches all images into a timeline mp4 with the
#     narrator audio playing continuously over the cuts
#   - Subtitle stage works the same: distributes captions over total audio
#
# Usage:
#   ./scripts/generate-longform.sh "<theme>" [persona] [durationSec] [shotCount]
#
# Examples:
#   ./scripts/generate-longform.sh "how the internet works"
#   ./scripts/generate-longform.sh "three days in Salta" mara 180 12
#   ./scripts/generate-longform.sh "a short history of jazz" mara 300 20
#
# Defaults: persona=mara, duration=180s (3 min), shotCount=auto (~14s/shot).
#
# The persona appears in every image, with the face of its reference photos.
# When it should only narrate, over scenes with no person in them (each image
# is then faster too):
#   FACE=off ./scripts/generate-longform.sh "three days in Salta" mara 60 4
#
# The script waits 10 minutes plus 5 for each shot, and at least 30. To set
# another limit, in minutes:  WAIT_MIN=120 ./scripts/generate-longform.sh ...
set -euo pipefail

THEME="${1:?usage: $0 \"<topic>\" [persona] [durationSec] [shotCount]}"
HANDLE="${2:-mara}"
DURATION="${3:-180}"
SHOT_COUNT="${4:-}"

# A wrong WAIT_MIN stops the script here, before anything is generated.
source "$(cd "$(dirname "$0")" && pwd)/lib/wait-time.sh"
longform_wait_min 0 >/dev/null || exit 2

# FACE=off: the persona only narrates. A wrong value stops the script too.
source "$(cd "$(dirname "$0")" && pwd)/lib/face-option.sh"
FACE_JSON=$(face_option) || exit 2

# The API key comes from SMF_API_KEY or from API_KEY_OPERATOR in .env.
source "$(cd "$(dirname "$0")" && pwd)/lib/api-auth.sh"
require_api_key
H='content-type: application/json'
API=http://localhost:3000/api/v1

# Stop with a message when the app is not running.
source "$(cd "$(dirname "$0")" && pwd)/lib/require-api.sh"
require_api
require_api_access

echo "==> Persona: $HANDLE | duration: ${DURATION}s | shots: ${SHOT_COUNT:-auto}"
PID=$(curl -s -H "$T" "$API/personas" \
  | jq -r --arg h "$HANDLE" '.items[] | select(.handle==$h) | .id')
[ -z "$PID" ] || [ "$PID" = "null" ] \
  && { echo "Persona '$HANDLE' does not exist"; missing_persona_hint; exit 1; }
echo "    PID=$PID"

# The newest idea of the persona before this run, to tell the idea this run
# asks for from an older one.
last_idea_id() {
  curl -s -H "$T" "$API/content-ideas?personaId=$PID" \
    | jq -r '[.items[]] | sort_by(.createdAt) | last | .id // empty'
}
PREV_IID=$(last_idea_id)

echo "==> Idea about: \"$THEME\""
curl -s -X POST -H "$T" -H "$H" "$API/content-ideas" \
  -d "$(jq -n --arg pid "$PID" --arg t "$THEME" \
    '{personaId:$pid,count:1,themes:[$t]}')" >/dev/null

# Wait until the new idea is stored: poll every 3 s, 90 s at most. An idea
# that was already there is not the one of this run.
IID=""
for i in $(seq 1 30); do
  IID=$(last_idea_id)
  [ -n "$IID" ] && [ "$IID" != "$PREV_IID" ] && break
  IID=""
  sleep 3
done
if [ -z "$IID" ]; then
  echo "    no idea was created in 90 s. Last error of the idea stage:"
  docker exec aivg-postgres psql -U aivg -d aivg -t -c \
    "SELECT stage, status, attempts, substring(coalesce(last_error::text,'-'),1,300) FROM render_jobs WHERE stage='idea' ORDER BY created_at DESC LIMIT 1;" \
    2>/dev/null || echo "    (could not query the database; check the app log)"
  exit 2
fi
echo "    IID=$IID"
curl -s -H "$T" "$API/content-ideas?personaId=$PID" \
  | jq --arg id "$IID" '.items[] | select(.id==$id) | {title, summary}'

curl -s -X POST -H "$T" "$API/content-ideas/$IID/approve" >/dev/null

# Build the script POST payload with format=long_form.
SCRIPT_PAYLOAD=$(jq -n \
  --arg iid "$IID" \
  --argjson dur "$DURATION" \
  --arg sc "$SHOT_COUNT" \
  --argjson face "$FACE_JSON" \
  '{ideaId:$iid, durationTargetSec:$dur, variants:1, format:"long_form"}
   + (if $sc == "" then {} else {shotCount:($sc|tonumber)} end) + $face')

# The scripts the idea already has, to tell the one this run asks for from
# an older one.
PREV_SIDS=$(curl -s -H "$T" "$API/scripts?ideaId=$IID" | jq -c '[(.items // [])[].id]')

echo "==> Script LONG-FORM (Ollama JSON-mode, ~30-90s; long-form output takes longer)"
curl -s -X POST -H "$T" -H "$H" "$API/scripts" -d "$SCRIPT_PAYLOAD" >/dev/null

# Long-form takes longer to generate (more output tokens). Allow up to 4 min.
echo "    waiting for the script (up to 4 min)…"
SID=""
for i in $(seq 1 80); do
  SID=$(curl -s -H "$T" "$API/scripts?ideaId=$IID" \
    | jq -r --argjson prev "$PREV_SIDS" '[(.items // [])[].id | select(. as $id | $prev | index($id) | not)] | last // empty')
  [ -n "$SID" ] && break
  if [ $((i % 10)) -eq 0 ]; then
    printf '      [%ds] still waiting…\n' "$((i * 3))"
  fi
  sleep 3
done
if [ -z "$SID" ]; then
  echo "    SID timeout — checking whether the script worker failed:"
  docker exec aivg-postgres psql -U aivg -d aivg -t -c \
    "SELECT stage, status, attempts, substring(coalesce(last_error::text,'-'),1,300) FROM render_jobs WHERE stage='script' ORDER BY created_at DESC LIMIT 1;" \
    2>/dev/null || echo "    (could not query the database; check the worker logs)"
  exit 3
fi
echo "    SID=$SID"

# Show shots so the operator can validate before spending GPU on N renders.
echo "==> Planned shots:"
curl -s -H "$T" "$API/scripts?ideaId=$IID" \
  | jq --arg sid "$SID" '.items[] | select(.id==$sid) | .structure | {hook, beats, cta, musicMood, shotCount: (.shots // [] | length), shots: (.shots // [] | map({order, durationSec, imagePrompt: (.imagePrompt[0:80])}))}'

curl -s -X POST -H "$T" "$API/scripts/$SID/approve" >/dev/null

echo "==> Render job (1 image PER SHOT + voice + composite multi-shot + subtitle)"
RID=$(curl -s -X POST -H "$T" -H "$H" "$API/render-jobs" \
  -d "{\"scriptId\":\"$SID\",\"deliverables\":[\"short_video\"]}" | jq -r .pipelineRunId)
echo "    RID=$RID"

# The wait grows with the number of shots: one image for each, and an image
# that keeps the face of the persona takes several minutes. WAIT_MIN sets
# another limit, in minutes.
SHOTS=$(curl -s -H "$T" "$API/scripts?ideaId=$IID" \
  | jq -r --arg sid "$SID" '[.items[] | select(.id==$sid) | .structure.shots // [] | length][0] // 0')
WAIT=$(longform_wait_min "$SHOTS") || exit 2
POLLS=$((WAIT * 4))
FINISHED=""
echo "==> Waiting for stages (max $WAIT min for $SHOTS shots, polling 15s)…"
for i in $(seq 1 "$POLLS"); do
  STAGES=$(curl -s -H "$T" "$API/render-jobs/$RID" \
    | jq -c '.stages | map({stage,status})')
  printf "[%3d/%d] %s\n" "$i" "$POLLS" "$STAGES"

  SUB_STATUS=$(echo "$STAGES" | jq -r '.[] | select(.stage=="subtitle") | .status' | head -1)
  COMP_STATUS=$(echo "$STAGES" | jq -r '.[] | select(.stage=="composite") | .status' | head -1)
  FINAL_STAGE="subtitle"; FINAL_STATUS="$SUB_STATUS"
  if [ -z "$SUB_STATUS" ]; then
    FINAL_STAGE="composite"; FINAL_STATUS="$COMP_STATUS"
  fi

  [ "$FINAL_STATUS" = "succeeded" ] && { echo "==> $FINAL_STAGE OK"; FINISHED=yes; break; }
  if [ "$FINAL_STATUS" = "failed" ] || [ "$FINAL_STATUS" = "dead_letter" ]; then
    echo "==> $FINAL_STAGE $FINAL_STATUS"
    FINISHED=yes
    break
  fi
  sleep 15
done

if [ -z "$FINISHED" ]; then
  echo "==> Not finished after $WAIT min. The app goes on working on it: this script only stopped waiting."
  echo "    Its state:  curl -s -H \"Authorization: Bearer \$(./scripts/api-key.sh)\" $API/render-jobs/$RID | jq '.stages | map({stage,status})'"
  echo "    To wait longer next time:  WAIT_MIN=$((WAIT * 2)) $0 ..."
fi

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
  echo "==> LOCAL_ASSET_STORAGE_PATH is not set in .env, so the mp4 cannot be located"
else
  echo "==> mp4 not found in $STORAGE_ROOT"
fi
