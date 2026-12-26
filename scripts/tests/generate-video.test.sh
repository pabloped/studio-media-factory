#!/usr/bin/env bash
# Tests for what scripts/generate-video.sh says when the persona cannot
# narrate a video.
#
# Run with: npm run check:scripts
#
# Nothing here talks to the app. `curl` is replaced by a stand-in that answers
# like an app with one persona that has no voice.
set -uo pipefail

SCRIPTS="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

PASSED=0
FAILED=0

pass() { PASSED=$((PASSED + 1)); }
fail() {
  FAILED=$((FAILED + 1))
  echo "  FAIL: $1" >&2
}

# assert_eq NAME EXPECTED ACTUAL
assert_eq() {
  if [ "$2" = "$3" ]; then pass; else fail "$1: expected '$2', got '$3'"; fi
}

# assert_contains NAME TEXT PART
assert_contains() {
  case "$2" in
    *"$3"*) pass ;;
    *) fail "$1: '$3' not found in: $2" ;;
  esac
}

# assert_not_contains NAME TEXT PART
assert_not_contains() {
  case "$2" in
    *"$3"*) fail "$1: '$3' found in: $2" ;;
    *) pass ;;
  esac
}

KEY="operator-key-for-the-video-test-00000001"
ENV_FILE="$WORK/env"
printf '%s\n' "API_KEY_OPERATOR=$KEY" >"$ENV_FILE"

BIN="$WORK/bin"
CURL_LOG="$WORK/curl.log"
mkdir -p "$BIN"
cat >"$BIN/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CURL_LOG"
for last; do :; done
case "$last" in
  */voice-profile) printf '404'; exit 0 ;;
esac
case "$*" in *"%{http_code}"*) printf '200'; exit 0 ;; esac
case "$last" in
  */personas) printf '{"items":[{"id":"p_nova","handle":"nova"}]}' ;;
esac
STUB
chmod +x "$BIN/curl"
export CURL_LOG

echo "generate-video.sh says what to do when the persona has no voice"

: >"$CURL_LOG"
OUT="$(env -u SMF_API_KEY PATH="$BIN:$PATH" SMF_ENV_FILE="$ENV_FILE" \
  "$SCRIPTS/generate-video.sh" "a topic" nova 2>&1)"
STATUS=$?

assert_eq "exit code" "1" "$STATUS"
assert_contains "names the persona" "$OUT" "Persona 'nova' has no voice"
assert_contains "gives the command that adds it" "$OUT" './scripts/create-persona.sh nova "<displayName>" <face.jpg> <voice.wav>'
# What a script prints ends up in pasted logs: it must never hold the key.
assert_not_contains "does not print the key" "$OUT" "$KEY"
assert_not_contains "does not print the header that carries it" "$OUT" "Bearer"
assert_eq "starts nothing" "0" "$(grep -c -- '-X POST' "$CURL_LOG" || true)"

echo "generate-video.sh leaves the face of the persona out with FACE=off"

# A second stand-in: an app where the persona has a voice and the video is
# made at once. The first list of ideas is empty and the next one has the new
# idea, which is how the script tells that its idea arrived.
cat >"$BIN/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CURL_LOG"
for last; do :; done
case "$*" in *"%{http_code}"*) printf '200'; exit 0 ;; esac
case "$last" in
  */personas) printf '{"items":[{"id":"p_nova","handle":"nova"}]}' ;;
  */content-ideas\?*)
    if [ -f "$CURL_LOG.asked" ]; then
      printf '{"items":[{"id":"i_1","createdAt":"2026-01-01","title":"t","summary":"s"}]}'
    else
      : >"$CURL_LOG.asked"
      printf '{"items":[]}'
    fi
    ;;
  */scripts\?*) printf '{"items":[{"id":"s_1","structure":{"hook":"h","beats":["b"],"cta":"c"}}]}' ;;
  */render-jobs/r_1) printf '{"stages":[{"stage":"subtitle","status":"succeeded"}]}' ;;
  */assets\?*) printf '{"items":[]}' ;;
  *) printf '{"pipelineRunId":"r_1"}' ;;
esac
STUB
printf '#!/usr/bin/env bash\nexit 0\n' >"$BIN/sleep"
chmod +x "$BIN/curl" "$BIN/sleep"

# run_video runs the script with that stand-in. The output goes to $OUT.
run_video() {
  : >"$CURL_LOG"
  rm -f "$CURL_LOG.asked"
  OUT="$(env -u SMF_API_KEY -u LOCAL_ASSET_STORAGE_PATH PATH="$BIN:$PATH" SMF_ENV_FILE="$ENV_FILE" \
    FACE="${FACE:-}" "$SCRIPTS/generate-video.sh" "a topic" nova 2>&1)"
  STATUS=$?
}
# The request that asks for the script.
script_request() { grep -- '"durationTargetSec"' "$CURL_LOG" || true; }

run_video
assert_contains "without FACE: the video is made" "$OUT" "subtitle OK"
assert_contains "without FACE: asks for a script" "$(script_request)" '"ideaId":"i_1"'
assert_not_contains "without FACE: the request does not mention it" "$(script_request)" "useIdentity"

FACE=off run_video
assert_contains "FACE=off: the video is made" "$OUT" "subtitle OK"
assert_contains "FACE=off: asks for a scene without the persona" "$(script_request)" '"useIdentity":false'

FACE=on run_video
assert_contains "FACE=on: asks for the persona" "$(script_request)" '"useIdentity":true'

FACE=maybe run_video
assert_eq "a wrong FACE: exit code" "2" "$STATUS"
assert_contains "a wrong FACE: says why" "$OUT" "FACE must be 'on' or 'off'"
assert_eq "a wrong FACE: sends no request" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
