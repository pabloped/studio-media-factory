#!/usr/bin/env bash
# Generate a video of a persona (default "mara") talking about a topic.
#
# Usage:
#   ./scripts/generate-video.sh "why small AI models matter"
#   ./scripts/generate-video.sh "three tips for travelling on a budget"
#   ./scripts/generate-video.sh "why small AI models matter" mara    # another persona
#
# Before the first run:
#   - the app running (npm run dev:all)
#   - Ollama up, with llama3.2:3b pulled  (infra/ollama/scripts/start.sh)
#   - ComfyUI up                        (infra/comfyui/scripts/start.sh)
#   - XTTS up                           (infra/xtts/scripts/start.sh)
#   - the persona created, with a face and a voice (scripts/create-persona.sh)
#   - .env with LOCAL_LLM_PROVIDER_ENABLED=true and LLM_DEFAULT_VENDOR=local-ollama
set -euo pipefail

THEME="${1:?usage: $0 \"<topic>\" [persona]}"
HANDLE="${2:-mara}"

T='Authorization: Bearer default:admin,operator'
H='content-type: application/json'
API=http://localhost:3000/api/v1

echo "==> Persona: $HANDLE"
PID=$(curl -s -H "$T" "$API/personas" \
  | jq -r --arg h "$HANDLE" '.items[] | select(.handle==$h) | .id')
[ -z "$PID" ] || [ "$PID" = "null" ] \
  && { echo "Persona '$HANDLE' does not exist"; exit 1; }
echo "    PID=$PID"

echo "==> Idea about: \"$THEME\""
curl -s -X POST -H "$T" -H "$H" "$API/content-ideas" \
  -d "$(jq -n --arg pid "$PID" --arg t "$THEME" \
    '{personaId:$pid,count:1,themes:[$t]}')" >/dev/null

# Wait until the idea is stored. Poll every 3 s, 90 s at most.
for i in $(seq 1 30); do
  IID=$(curl -s -H "$T" "$API/content-ideas?personaId=$PID" \
    | jq -r '[.items[]] | sort_by(.createdAt) | last | .id')
  [ -n "$IID" ] && [ "$IID" != "null" ] && break
  sleep 3
done
echo "    IID=$IID"
curl -s -H "$T" "$API/content-ideas?personaId=$PID" \
  | jq --arg id "$IID" '.items[] | select(.id==$id) | {title, summary, vendor: .source.vendor}'

curl -s -X POST -H "$T" "$API/content-ideas/$IID/approve" >/dev/null

echo "==> Script (Ollama, in the language of the voice profile)"
curl -s -X POST -H "$T" -H "$H" "$API/scripts" \
  -d "{\"ideaId\":\"$IID\",\"durationTargetSec\":30,\"variants\":1}" >/dev/null

# Poll for the script. Ollama in JSON mode takes ~15 s, or 60-90 s when
# Wav2Lip is also using the CPU. Allow 3 min.
echo "    waiting for the script (Ollama JSON mode, up to 3 min on a busy CPU)…"
for i in $(seq 1 60); do
  SID=$(curl -s -H "$T" "$API/scripts?ideaId=$IID" | jq -r '.items[0].id // empty')
  [ -n "$SID" ] && break
  if [ $((i % 10)) -eq 0 ]; then
    printf '      [%ds] still waiting…\n' "$((i * 3))"
  fi
  sleep 3
done
if [ -z "$SID" ]; then
  echo "    SID timeout — checking whether the script worker failed:"
  docker exec aivg-postgres psql -U aivg -d aivg -t -c \
    "SELECT stage, status, attempts, substring(coalesce(last_error::text,'-'),1,200) FROM render_jobs WHERE stage='script' ORDER BY created_at DESC LIMIT 1;" \
    2>/dev/null || echo "    (could not query the database; check the worker logs)"
  exit 3
fi
echo "    SID=$SID"
curl -s -H "$T" "$API/scripts?ideaId=$IID" \
  | jq '.items[0] | {vendor: .source.vendor, hook: .structure.hook, beats: .structure.beats, cta: .structure.cta}'

curl -s -X POST -H "$T" "$API/scripts/$SID/approve" >/dev/null

echo "==> Render job (image + voice + composite)"
RID=$(curl -s -X POST -H "$T" -H "$H" "$API/render-jobs" \
  -d "{\"scriptId\":\"$SID\",\"deliverables\":[\"short_video\"]}" | jq -r .pipelineRunId)
echo "    RID=$RID"

# Poll stages every 10 s, 12 min at most (lip-sync on CPU + composite + subtitle).
# The final stage depends on what is enabled:
#  - with subtitles    → wait for subtitle=succeeded (burned-in captions)
#  - without subtitles → wait for composite=succeeded
echo "==> Waiting for stages (max 12 min, polling 10s)…"
for i in $(seq 1 72); do
  STAGES=$(curl -s -H "$T" "$API/render-jobs/$RID" \
    | jq -c '.stages | map({stage,status})')
  printf "[%2d/72] %s\n" "$i" "$STAGES"

  # No subtitle stage? Then composite is the final one.
  SUB_STATUS=$(echo "$STAGES" | jq -r '.[] | select(.stage=="subtitle") | .status' | head -1)
  COMP_STATUS=$(echo "$STAGES" | jq -r '.[] | select(.stage=="composite") | .status' | head -1)
  FINAL_STAGE="subtitle"; FINAL_STATUS="$SUB_STATUS"
  if [ -z "$SUB_STATUS" ]; then
    FINAL_STAGE="composite"; FINAL_STATUS="$COMP_STATUS"
  fi

  [ "$FINAL_STATUS" = "succeeded" ] && { echo "==> $FINAL_STAGE OK"; break; }
  if [ "$FINAL_STATUS" = "failed" ] || [ "$FINAL_STATUS" = "dead_letter" ]; then
    echo "==> $FINAL_STAGE $FINAL_STATUS — continuing, to show the partial assets"
    break
  fi
  sleep 10
done

echo "==> Generated assets:"
curl -s -H "$T" "$API/assets?pipelineRunId=$RID" \
  | jq '.items[] | {type, status, vendor: .source.vendor, storagePath}'

# Find the mp4. Standard path: $LOCAL_ASSET_STORAGE_PATH (or /tmp/aivg/storage)
STORAGE_ROOT="${LOCAL_ASSET_STORAGE_PATH:-$HOME/aivg-storage}"
[ ! -d "$STORAGE_ROOT" ] && STORAGE_ROOT=/tmp/aivg/storage

# Prefer the mp4 with burned-in captions (subtitle stage). If that stage did
# not run, use the plain composite.
MP4=$(find "$STORAGE_ROOT" -path "*/$RID/subtitle/sub_*.mp4" 2>/dev/null | head -1)
if [ -z "$MP4" ]; then
  MP4=$(find "$STORAGE_ROOT" -path "*/$RID/composite/cmp_*.mp4" 2>/dev/null | head -1)
fi
touch /tmp/.aivg-marker

if [ -n "$MP4" ]; then
  echo ""
  echo "==> Video ready:"
  ls -lh "$MP4"
  file "$MP4"
else
  echo "==> mp4 not found in $STORAGE_ROOT"
fi
