#!/usr/bin/env bash
# Tests for scripts/create-persona.sh: what it sends to the app, what it says
# when a step fails, and how it completes a persona that already exists.
#
# Run with: npm run check:scripts
#
# Nothing here talks to the app. `curl` is replaced by a stand-in that records
# each request and answers what the test asks for.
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

KEY="operator-key-for-the-persona-test-000001"
ENV_FILE="$WORK/env"
printf '%s\n' "API_KEY_OPERATOR=$KEY" >"$ENV_FILE"

# The files of a persona, in a folder the test runs the script from.
mkdir -p "$WORK/files/photos"
printf 'png' >"$WORK/files/photos/face.png"
printf 'png' >"$WORK/files/photos/face2.png"
printf 'wav' >"$WORK/files/voice.wav"

# A stand-in for curl. It writes one line for each request to $CURL_LOG:
# the method, the address and the body. What it answers:
#   STUB_PERSONAS   the list of personas (default: none)
#   STUB_HAS_FACE   yes when the persona has reference photos
#   STUB_HAS_VOICE  yes when the persona has a voice
#   STUB_CREATE, STUB_FACE, STUB_VOICE   "CODE BODY" for that step
BIN="$WORK/bin"
CURL_LOG="$WORK/curl.log"
mkdir -p "$BIN"
cat >"$BIN/curl" <<'STUB'
#!/usr/bin/env bash
method=GET out="" data="" url="" code_wanted=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -X) method="$2"; shift ;;
    -o) out="$2"; shift ;;
    -d) data="$2"; shift ;;
    -w) code_wanted=yes; shift ;;
    -H | --max-time) shift ;;
    -s) ;;
    *) url="$1" ;;
  esac
  shift
done
printf '%s %s %s\n' "$method" "$url" "$data" >>"$CURL_LOG"

answer() { code="$1"; body="$2"; }
step() { # step "CODE BODY" DEFAULT_CODE DEFAULT_BODY
  if [ -n "$1" ]; then answer "${1%% *}" "${1#* }"; else answer "$2" "$3"; fi
}
answer 200 '{}'
case "$method $url" in
  "GET "*/healthz) ;;
  "GET "*/personas) answer 200 "${STUB_PERSONAS:-{\"items\":[]\}}" ;;
  "POST "*/personas) step "${STUB_CREATE:-}" 201 '{"id":"p_new"}' ;;
  "POST "*/activate) ;;
  "GET "*/visual-identity)
    if [ "${STUB_HAS_FACE:-}" = yes ]; then answer 200 '{"id":"vi_1"}'; else answer 404 '{"detail":"No visual identity configured for this persona"}'; fi ;;
  "GET "*/voice-profile)
    if [ "${STUB_HAS_VOICE:-}" = yes ]; then answer 200 '{"id":"vp_1"}'; else answer 404 '{"detail":"No voice profile configured for this persona"}'; fi ;;
  "POST "*/visual-identity-from-paths)
    step "${STUB_FACE:-}" 201 '{"visualIdentity":{"id":"vi_1"},"assets":[{"id":"a_1"},{"id":"a_2"}]}' ;;
  "POST "*/voice-profile-from-path)
    step "${STUB_VOICE:-}" 201 '{"voiceProfile":{"vendor":"local-xtts","vendorVoiceId":"nova","settings":{"language":"en"}}}' ;;
esac
[ -n "$out" ] && printf '%s' "$body" >"$out"
[ -z "$out" ] && printf '%s' "$body"
[ -n "$code_wanted" ] && printf '%s' "$code"
exit 0
STUB
chmod +x "$BIN/curl"
export CURL_LOG

# run_create ARGS... runs the script from the folder of the files. The output
# goes to $OUT, the exit code to $STATUS and the requests to $CURL_LOG.
run_create() {
  : >"$CURL_LOG"
  OUT="$(cd "$WORK/files" && env -u SMF_API_KEY -u LANG_CODE PATH="$BIN:$PATH" SMF_ENV_FILE="$ENV_FILE" \
    STUB_PERSONAS="${STUB_PERSONAS:-}" STUB_HAS_FACE="${STUB_HAS_FACE:-}" STUB_HAS_VOICE="${STUB_HAS_VOICE:-}" \
    STUB_CREATE="${STUB_CREATE:-}" STUB_FACE="${STUB_FACE:-}" STUB_VOICE="${STUB_VOICE:-}" \
    "$SCRIPTS/create-persona.sh" "$@" 2>&1)"
  STATUS=$?
}
sent() { grep -c -- "$1" "$CURL_LOG" || true; }

NOVA='{"items":[{"id":"p_mara","handle":"mara"},{"id":"p_nova","handle":"nova"}]}'

echo "create-persona.sh creates a persona with a face and a voice"

run_create nova "Nova" photos/face.png,photos/face2.png voice.wav technology "artificial intelligence"
assert_eq "exit code" "0" "$STATUS"
assert_contains "creates the persona" "$(cat "$CURL_LOG")" 'POST http://localhost:3000/api/v1/personas {'
assert_contains "with its niche" "$(cat "$CURL_LOG")" '"artificial intelligence"'
# The app opens the files itself, from another folder: a relative path is not found there.
assert_contains "sends the first photo with its absolute path" "$(cat "$CURL_LOG")" "\"$WORK/files/photos/face.png\""
assert_contains "and the second" "$(cat "$CURL_LOG")" "\"$WORK/files/photos/face2.png\""
assert_contains "one role for each photo" "$(cat "$CURL_LOG")" '"roles": [
    "face",
    "face"
  ]'
assert_contains "sends the voice with its absolute path" "$(cat "$CURL_LOG")" "\"path\": \"$WORK/files/voice.wav\""
assert_contains "the language is English by default" "$(cat "$CURL_LOG")" '"language": "en"'
assert_contains "counts the photos that were saved" "$OUT" '"photosSaved": 2'
assert_contains "shows the voice" "$OUT" '"vendor": "local-xtts"'
assert_contains "says it is done" "$OUT" "Done. Try:"
assert_not_contains "does not print the key" "$OUT" "$KEY"

echo "create-persona.sh stops when a step fails, and says why"

STUB_FACE='400 {"detail":"Cannot read file: /x/face.png (ENOENT)"}' run_create nova "Nova" photos/face.png voice.wav
assert_eq "face: exit code" "3" "$STATUS"
assert_contains "face: gives the reason of the app" "$OUT" "Cannot read file: /x/face.png (ENOENT)"
assert_contains "face: says what to do" "$OUT" "run the same command again"
assert_not_contains "face: does not say it is done" "$OUT" "Done."
assert_eq "face: does not go on to the voice" "0" "$(sent voice-profile-from-path)"

STUB_VOICE='400 {"detail":"Voice clone failed: XTTS is not running"}' run_create nova "Nova" photos/face.png voice.wav
assert_eq "voice: exit code" "4" "$STATUS"
assert_contains "voice: gives the reason of the app" "$OUT" "Voice clone failed: XTTS is not running"
assert_not_contains "voice: does not say it is done" "$OUT" "Done."

STUB_CREATE='400 {"detail":"Invalid persona request"}' run_create "Not A Handle" "Nova" photos/face.png voice.wav
assert_eq "create: exit code" "2" "$STATUS"
assert_contains "create: gives the reason of the app" "$OUT" "Invalid persona request"
assert_eq "create: sends no photo" "0" "$(sent visual-identity-from-paths)"

STUB_FACE='500 not json at all' run_create nova "Nova" photos/face.png voice.wav
assert_eq "an answer that is not JSON: exit code" "3" "$STATUS"
assert_contains "an answer that is not JSON: gives the status" "$OUT" "HTTP 500"

echo "create-persona.sh completes a persona that already exists"

STUB_PERSONAS="$NOVA" run_create nova "Nova" photos/face.png voice.wav
assert_eq "nothing yet: exit code" "0" "$STATUS"
assert_contains "nothing yet: says that it exists" "$OUT" "already exists"
assert_contains "nothing yet: uses the persona that is there" "$OUT" "PID=p_nova"
assert_eq "nothing yet: creates no second persona" "0" "$(grep -c 'POST http://localhost:3000/api/v1/personas {' "$CURL_LOG" || true)"
assert_eq "nothing yet: adds the face" "1" "$(sent 'personas/p_nova/visual-identity-from-paths')"
assert_eq "nothing yet: adds the voice" "1" "$(sent 'personas/p_nova/voice-profile-from-path')"
assert_contains "nothing yet: says it is done" "$OUT" "Done. Try:"

STUB_PERSONAS="$NOVA" STUB_HAS_FACE=yes run_create nova "Nova" photos/face.png voice.wav
assert_eq "face only: exit code" "0" "$STATUS"
assert_contains "face only: leaves the photos" "$OUT" "already has reference photos"
assert_eq "face only: sends no photo" "0" "$(sent visual-identity-from-paths)"
assert_eq "face only: adds the voice" "1" "$(sent voice-profile-from-path)"

STUB_PERSONAS="$NOVA" STUB_HAS_FACE=yes STUB_HAS_VOICE=yes run_create nova "Nova" photos/face.png voice.wav
assert_eq "complete: exit code" "0" "$STATUS"
assert_contains "complete: says that nothing was changed" "$OUT" "Nothing was changed"
assert_not_contains "complete: does not say it is done" "$OUT" "Done."
assert_eq "complete: sends no photo" "0" "$(sent visual-identity-from-paths)"
assert_eq "complete: sends no voice" "0" "$(sent voice-profile-from-path)"

echo "create-persona.sh checks the files before it sends anything"

run_create nova "Nova" photos/missing.png voice.wav
assert_eq "missing photo: exit code" "1" "$STATUS"
assert_contains "missing photo: names it" "$OUT" "not found: photos/missing.png"
assert_eq "missing photo: sends no request" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"

run_create nova "Nova" photos/face.png missing.wav
assert_eq "missing voice: exit code" "1" "$STATUS"
assert_eq "missing voice: sends no request" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
