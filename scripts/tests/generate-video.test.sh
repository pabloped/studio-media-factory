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

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
