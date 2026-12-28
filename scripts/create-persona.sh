#!/usr/bin/env bash
# Create a persona with a face and a voice.
# Then you can run ./scripts/generate-video.sh "<topic>" <handle>.
#
# Usage:
#   ./scripts/create-persona.sh <handle> "<displayName>" <face.jpg> <voice.wav> [niche...]
#
# Examples:
#   ./scripts/create-persona.sh juan "Juan Travel" \
#     /path/to/photos/juan.jpg /path/to/audio/juan.wav \
#     "travel" "adventure"
#
#   # several photos of the face (better identity), one voice:
#   ./scripts/create-persona.sh ana "Ana Cooks" \
#     /path/to/photos/ana1.jpg,/path/to/photos/ana2.jpg,/path/to/photos/ana3.jpg \
#     /path/to/audio/ana.wav \
#     "cooking"
#
# The paths can be relative to the folder you run the script from.
#
# When the persona already exists, the script completes it: it adds the face
# or the voice that is missing and leaves what the persona already has. So
# after a step fails, fix the cause and run the same command again.
#
# Exit codes: 1 a file or the app is missing, 2 the persona could not be
# created, 3 the face photos could not be saved, 4 the voice could not be
# cloned.
set -euo pipefail

HANDLE="${1:?usage: $0 <handle> <displayName> <face.jpg[,face2.jpg,...]> <voice.wav> [niche...]}"
DISPLAY="${2:?missing displayName}"
FACES="${3:?missing path to the face photo (or a comma-separated list)}"
VOICE="${4:?missing path to the voice WAV}"
shift 4
NICHE_JSON=$(printf '%s\n' "$@" | jq -R . | jq -s .)
[ "$NICHE_JSON" = "[]" ] && NICHE_JSON='["general"]'

# The API key comes from SMF_API_KEY or from API_KEY_OPERATOR in .env.
source "$(cd "$(dirname "$0")" && pwd)/lib/api-auth.sh"
require_api_key
H='content-type: application/json'
API=http://localhost:3000/api/v1

# abs_path FILE prints the absolute path of a file that exists. The app reads
# the file itself, from its own folder, so a relative path would not be found.
abs_path() {
  printf '%s/%s\n' "$(cd "$(dirname "$1")" && pwd)" "$(basename "$1")"
}

# Check the files, and make their paths absolute.
PATHS_JSON='[]'
IFS=',' read -r -a FACE_LIST <<<"$FACES"
for f in "${FACE_LIST[@]}"; do
  [ -f "$f" ] || { echo "not found: $f" >&2; exit 1; }
  PATHS_JSON=$(jq -c --arg p "$(abs_path "$f")" '. + [$p]' <<<"$PATHS_JSON")
done
[ -f "$VOICE" ] || { echo "not found: $VOICE" >&2; exit 1; }
VOICE_ABS=$(abs_path "$VOICE")

# Stop with a message when the app is not running.
source "$(cd "$(dirname "$0")" && pwd)/lib/require-api.sh"
require_api
require_api_access

RESP="$(mktemp)"
trap 'rm -f "$RESP"' EXIT

# call METHOD URL [JSON] sends a request. The answer goes to the file $RESP
# and the status code to $CODE.
call() {
  if [ -n "${3:-}" ]; then
    CODE=$(curl -s -o "$RESP" -w '%{http_code}' -X "$1" -H "$T" -H "$H" "$2" -d "$3" || echo "000")
  else
    CODE=$(curl -s -o "$RESP" -w '%{http_code}' -X "$1" -H "$T" "$2" || echo "000")
  fi
}

succeeded() {
  case "$CODE" in 2??) return 0 ;; *) return 1 ;; esac
}

# The reason the app gave for refusing the last request.
reason() {
  local detail
  detail=$(jq -r '.detail // .title // empty' "$RESP" 2>/dev/null || true)
  if [ -n "$detail" ]; then
    printf '%s (HTTP %s)\n' "$detail" "$CODE"
  else
    printf 'HTTP %s\n' "$CODE"
  fi
}

run_again() {
  echo "The persona '$HANDLE' exists, without this part. Fix the cause and run the same command again: it adds what is missing." >&2
}

call GET "$API/personas"
succeeded || { echo "could not list the personas: $(reason)" >&2; exit 2; }
PID=$(jq -r --arg h "$HANDLE" '[.items[] | select(.handle==$h)][0].id // empty' "$RESP")

EXISTED=""
if [ -n "$PID" ]; then
  EXISTED=yes
  echo "==> Persona $HANDLE already exists: adding what it lacks"
else
  echo "==> Creating persona $HANDLE"
  call POST "$API/personas" "$(jq -n --arg h "$HANDLE" --arg d "$DISPLAY" --argjson n "$NICHE_JSON" \
    '{handle:$h, displayName:$d, niche:$n}')"
  succeeded || { echo "could not create the persona: $(reason)" >&2; exit 2; }
  PID=$(jq -r '.id // empty' "$RESP")
  [ -n "$PID" ] || { echo "could not create the persona: the app gave no id" >&2; exit 2; }
fi
echo "    PID=$PID"

call POST "$API/personas/$PID/activate"

ADDED=""

echo "==> Face photos"
HAS_FACE=""
if [ -n "$EXISTED" ]; then
  call GET "$API/personas/$PID/visual-identity"
  succeeded && HAS_FACE=yes
fi
if [ -n "$HAS_FACE" ]; then
  echo "    it already has reference photos, left as they are"
else
  ROLES_JSON=$(jq -c 'map("face")' <<<"$PATHS_JSON")
  call POST "$API/personas/$PID/visual-identity-from-paths" \
    "$(jq -n --argjson p "$PATHS_JSON" --argjson r "$ROLES_JSON" '{paths:$p, roles:$r}')"
  if ! succeeded; then
    echo "could not save the face photos: $(reason)" >&2
    run_again
    exit 3
  fi
  jq '{visualIdentity: .visualIdentity.id, photosSaved: (.assets // [] | length)}' "$RESP"
  ADDED=yes
fi

echo "==> Voice (XTTS)"
HAS_VOICE=""
if [ -n "$EXISTED" ]; then
  call GET "$API/personas/$PID/voice-profile"
  succeeded && HAS_VOICE=yes
fi
if [ -n "$HAS_VOICE" ]; then
  echo "    it already has a voice, left as it is"
else
  LANG="${LANG_CODE:-en}"   # language of the voice; Spanish: LANG_CODE=es
  call POST "$API/personas/$PID/voice-profile-from-path" \
    "$(jq -n --arg p "$VOICE_ABS" --arg l "$LANG" '{path:$p, language:$l}')"
  if ! succeeded; then
    echo "could not clone the voice: $(reason)" >&2
    run_again
    exit 4
  fi
  jq '.voiceProfile | {vendor, vendorVoiceId, lang: .settings.language}' "$RESP"
  ADDED=yes
fi

echo ""
if [ -z "$ADDED" ]; then
  echo "Persona '$HANDLE' already has a face and a voice. Nothing was changed."
else
  echo "Done. Try:"
  echo "  ./scripts/generate-video.sh \"any topic\" $HANDLE"
fi
