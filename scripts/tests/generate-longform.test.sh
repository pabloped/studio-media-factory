#!/usr/bin/env bash
# Tests for how long scripts/generate-longform.sh waits for a video, and for
# what it says when the wait ends before the video does.
#
# Run with: npm run check:scripts
#
# Nothing here talks to the app. `curl` is replaced by a stand-in that answers
# like an app whose video never finishes, and `sleep` by one that does not wait.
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

echo "The wait grows with the number of shots"

# shellcheck source=../lib/wait-time.sh
source "$SCRIPTS/lib/wait-time.sh"
unset WAIT_MIN

assert_eq "4 shots" "30" "$(longform_wait_min 4)"
# 13 shots is what a video of 180 seconds gets. At 3 to 4 minutes an image
# they take about 45 minutes, which the old limit of 30 did not cover.
assert_eq "13 shots" "75" "$(longform_wait_min 13)"
assert_eq "20 shots" "110" "$(longform_wait_min 20)"
assert_eq "no shots" "30" "$(longform_wait_min 0)"
assert_eq "a count that is not a number" "30" "$(longform_wait_min null)"
assert_eq "no count at all" "30" "$(longform_wait_min)"

echo "WAIT_MIN sets another limit"

assert_eq "WAIT_MIN=120" "120" "$(WAIT_MIN=120 longform_wait_min 4)"
assert_eq "WAIT_MIN shorter than the default" "5" "$(WAIT_MIN=5 longform_wait_min 13)"
for BAD in abc 0 1.5 -3 "10 min"; do
  OUT="$(WAIT_MIN="$BAD" longform_wait_min 4 2>&1)"
  assert_eq "WAIT_MIN='$BAD' is refused" "2" "$?"
  assert_contains "WAIT_MIN='$BAD' says why" "$OUT" "whole number of minutes"
done

echo "generate-longform.sh says so when the wait ends before the video"

ENV_FILE="$WORK/env"
printf '%s\n' "API_KEY_OPERATOR=operator-key-for-the-longform-test-0001" >"$ENV_FILE"

# A stand-in for curl: an app with one persona, where the script is written
# at once and the video stays in the image stage, or finishes when
# STUB_DONE=yes.
BIN="$WORK/bin"
mkdir -p "$BIN"
CURL_LOG="$WORK/curl.log"
export CURL_LOG
cat >"$BIN/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CURL_LOG"
# The address is the argument that starts with http, wherever it is: a
# request with a body has the body after it.
url=""
for arg; do case "$arg" in http*) url="$arg" ;; esac; done
case "$*" in *"%{http_code}"*) printf '200'; exit 0 ;; esac
case "$url" in
  */healthz) ;;
  */personas) printf '{"items":[{"id":"p_1","handle":"mara"}]}' ;;
  # The persona has an older idea, which has an older script with no shots.
  # The idea of this run appears once it was asked for, and its script too.
  */content-ideas)
    : >"$CURL_LOG.idea"
    printf '{"pipelineRunId":"r_idea"}'
    ;;
  */content-ideas\?*)
    if [ -f "$CURL_LOG.idea" ]; then
      printf '{"items":[{"id":"i_old","createdAt":"2026-01-01","title":"old","summary":"s"},{"id":"i_1","createdAt":"2026-01-02","title":"t","summary":"s"}]}'
    else
      printf '{"items":[{"id":"i_old","createdAt":"2026-01-01","title":"old","summary":"s"}]}'
    fi
    ;;
  */scripts)
    : >"$CURL_LOG.script"
    printf '{"jobId":"j_1"}'
    ;;
  */scripts\?ideaId=i_old) printf '{"items":[{"id":"s_old","structure":{"hook":"h","beats":["b"],"cta":"c"}}]}' ;;
  */scripts\?*)
    if [ -f "$CURL_LOG.script" ]; then
      printf '{"items":[{"id":"s_1","structure":{"hook":"h","beats":["b"],"cta":"c","shots":[{"order":0,"durationSec":5,"imagePrompt":"a"},{"order":1,"durationSec":5,"imagePrompt":"b"}]}}]}'
    else
      printf '{"items":[]}'
    fi
    ;;
  */render-jobs/r_1)
    if [ "${STUB_DONE:-}" = "yes" ]; then
      printf '{"stages":[{"stage":"image","status":"succeeded"},{"stage":"subtitle","status":"succeeded"}]}'
    else
      printf '{"stages":[{"stage":"image","status":"running"}]}'
    fi
    ;;
  */assets\?*) printf '{"items":[]}' ;;
  *) printf '{"pipelineRunId":"r_1"}' ;;
esac
STUB
printf '#!/usr/bin/env bash\nexit 0\n' >"$BIN/sleep"
chmod +x "$BIN/curl" "$BIN/sleep"

# run_longform runs the script with the stand-ins. The output goes to $OUT.
run_longform() {
  : >"$CURL_LOG"
  rm -f "$CURL_LOG.idea" "$CURL_LOG.script"
  OUT="$(env -u SMF_API_KEY -u LOCAL_ASSET_STORAGE_PATH PATH="$BIN:$PATH" SMF_ENV_FILE="$ENV_FILE" \
    WAIT_MIN="${WAIT_MIN:-}" STUB_DONE="${STUB_DONE:-}" FACE="${FACE:-}" \
    "$SCRIPTS/generate-longform.sh" "a topic" mara 60 2 2>&1)"
  STATUS=$?
}

WAIT_MIN=1 run_longform
assert_contains "says how long it waits, and for how many shots" "$OUT" "max 1 min for 2 shots"
assert_contains "polls four times a minute" "$OUT" "[  4/4]"
assert_not_contains "and no more" "$OUT" "/5]"
assert_contains "says that it stopped waiting" "$OUT" "Not finished after 1 min"
assert_contains "says that the app goes on" "$OUT" "The app goes on working on it"
assert_contains "names the job" "$OUT" "render-jobs/r_1"
assert_contains "says how to wait longer" "$OUT" "WAIT_MIN=2"

run_longform
assert_contains "without WAIT_MIN: the wait of two shots" "$OUT" "max 30 min for 2 shots"
assert_contains "without WAIT_MIN: 120 polls" "$OUT" "[120/120]"

WAIT_MIN=1 STUB_DONE=yes run_longform
assert_contains "a finished video: says so" "$OUT" "subtitle OK"
assert_not_contains "a finished video: no word about the wait" "$OUT" "Not finished"

WAIT_MIN=soon run_longform
assert_eq "a wrong WAIT_MIN: exit code" "2" "$STATUS"
assert_contains "a wrong WAIT_MIN: says why" "$OUT" "whole number of minutes"
assert_not_contains "a wrong WAIT_MIN: nothing was started" "$OUT" "Persona:"

echo "generate-longform.sh uses the idea and the script of this run"

# The persona already had an idea with a short script. Taking the newest idea
# at once, and the first script of an idea, made the video of that old script.
WAIT_MIN=1 STUB_DONE=yes run_longform
assert_contains "waits for the new idea" "$OUT" "IID=i_1"
assert_not_contains "does not take the older idea" "$OUT" "IID=i_old"
assert_contains "waits for the new script" "$OUT" "SID=s_1"
assert_contains "asks for the script of the new idea" "$(cat "$CURL_LOG")" '"ideaId": "i_1"'
assert_contains "makes the video of the new script" "$(cat "$CURL_LOG")" '"scriptId":"s_1"'
assert_contains "counts the shots of the new script" "$OUT" "for 2 shots"

echo "generate-longform.sh leaves the face of the persona out with FACE=off"

# Every request of the run. Only the one that asks for the script can carry
# the option.
script_request() { cat "$CURL_LOG"; }

WAIT_MIN=1 STUB_DONE=yes run_longform
assert_contains "without FACE: asks for a long script" "$(script_request)" '"format": "long_form"'
assert_not_contains "without FACE: the request does not mention it" "$(script_request)" "useIdentity"

FACE=off WAIT_MIN=1 STUB_DONE=yes run_longform
assert_contains "FACE=off: asks for scenes without the persona" "$(script_request)" '"useIdentity": false'

FACE=on WAIT_MIN=1 STUB_DONE=yes run_longform
assert_contains "FACE=on: asks for the persona" "$(script_request)" '"useIdentity": true'

FACE=maybe WAIT_MIN=1 run_longform
assert_eq "a wrong FACE: exit code" "2" "$STATUS"
assert_contains "a wrong FACE: says why" "$OUT" "FACE must be 'on' or 'off'"
assert_eq "a wrong FACE: sends no request" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
