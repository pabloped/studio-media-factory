#!/usr/bin/env bash
# Tests for the check scripts/run-from-spec.sh makes on a spec file before it
# sends anything to the app.
#
# Run with: npm run check:scripts
#
# Nothing here talks to the app. `curl` is replaced by a stand-in that records
# how it was called, and the key comes from a file in a temporary folder.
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

ENV_FILE="$WORK/env"
printf '%s\n' "API_KEY_OPERATOR=operator-key-for-the-spec-test-00000001" >"$ENV_FILE"

# A stand-in for curl that only records that it was called.
BIN="$WORK/bin"
CURL_LOG="$WORK/curl.log"
mkdir -p "$BIN"
cat >"$BIN/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CURL_LOG"
printf '%s' "000"
STUB
chmod +x "$BIN/curl"
export CURL_LOG

FULL='{"personaHandle":"mara","durationTargetSec":30,"ideaTitle":"A title","ideaSummary":"A summary.","structure":{"hook":"h","beats":["b"],"cta":"c"}}'

# run_spec JSON runs the script on a spec with that content. The output goes
# to $OUT and the exit code to $STATUS.
run_spec() {
  local file="$WORK/spec.json"
  printf '%s\n' "$1" >"$file"
  : >"$CURL_LOG"
  OUT="$(env -u SMF_API_KEY PATH="$BIN:$PATH" SMF_ENV_FILE="$ENV_FILE" \
    "$SCRIPTS/run-from-spec.sh" "$file" 2>&1)"
  STATUS=$?
}

echo "run-from-spec.sh names the required fields a spec lacks"

for FIELD in personaHandle durationTargetSec ideaTitle ideaSummary; do
  run_spec "$(printf '%s' "$FULL" | jq -c "del(.$FIELD)")"
  assert_eq "without $FIELD: exit code" "3" "$STATUS"
  assert_contains "without $FIELD: the message lists it" "$OUT" "$FIELD"
  assert_eq "without $FIELD: sends no request" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"
done

run_spec "$(printf '%s' "$FULL" | jq -c '.ideaSummary = ""')"
assert_eq "empty ideaSummary: exit code" "3" "$STATUS"

for FIELD in hook beats cta; do
  run_spec "$(printf '%s' "$FULL" | jq -c "del(.structure.$FIELD)")"
  assert_eq "without structure.$FIELD: exit code" "3" "$STATUS"
done

echo "run-from-spec.sh sends a complete spec"

run_spec "$FULL"
# The stand-in answers like an app that is not running, which is exit code 4.
assert_eq "complete spec: passes the check" "4" "$STATUS"
assert_contains "complete spec: calls the import route" "$(cat "$CURL_LOG")" "/scripts/import"

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
