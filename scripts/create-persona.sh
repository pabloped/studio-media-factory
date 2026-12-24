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

# Check the files
for f in $(echo "$FACES" | tr ',' ' '); do
  [ ! -f "$f" ] && { echo "not found: $f"; exit 1; }
done
[ ! -f "$VOICE" ] && { echo "not found: $VOICE"; exit 1; }

# Stop with a message when the app is not running.
source "$(cd "$(dirname "$0")" && pwd)/lib/require-api.sh"
require_api
require_api_access

echo "==> Creating persona $HANDLE"
PID=$(curl -s -X POST -H "$T" -H "$H" "$API/personas" \
  -d "$(jq -n --arg h "$HANDLE" --arg d "$DISPLAY" --argjson n "$NICHE_JSON" \
    '{handle:$h, displayName:$d, niche:$n}')" | jq -r .id)
[ -z "$PID" ] || [ "$PID" = "null" ] && { echo "could not create the persona"; exit 2; }
echo "    PID=$PID"

curl -s -X POST -H "$T" "$API/personas/$PID/activate" >/dev/null

echo "==> Uploading face photos"
PATHS_JSON=$(echo "$FACES" | tr ',' '\n' | jq -R . | jq -s .)
N=$(echo "$PATHS_JSON" | jq 'length')
ROLES_JSON=$(jq -n --argjson n "$N" '[range(0;$n) | "face"]')
curl -s -X POST -H "$T" -H "$H" "$API/personas/$PID/visual-identity-from-paths" \
  -d "$(jq -n --argjson p "$PATHS_JSON" --argjson r "$ROLES_JSON" \
    '{paths:$p, roles:$r}')" | jq '{visualIdentity, refsCreated: (.created // [] | length)}'

echo "==> Cloning voice (XTTS)"
LANG="${LANG_CODE:-en}"   # language of the voice; Spanish: LANG_CODE=es
curl -s -X POST -H "$T" -H "$H" "$API/personas/$PID/voice-profile-from-path" \
  -d "$(jq -n --arg p "$VOICE" --arg l "$LANG" \
    '{path:$p, language:$l}')" \
  | jq '.voiceProfile | {vendor, vendorVoiceId, lang: .settings.language}'

echo ""
echo "Done. Try:"
echo "  ./scripts/generate-video.sh \"any topic\" $HANDLE"
