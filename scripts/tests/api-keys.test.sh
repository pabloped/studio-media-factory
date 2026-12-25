#!/usr/bin/env bash
# Tests for the API key helpers: scripts/lib/api-auth.sh, scripts/api-key.sh
# and scripts/setup-api-keys.sh, and for the scripts that use them.
#
# Run with: npm run check:scripts
#
# Nothing here talks to the app. Each test works on files in a temporary
# folder, and `curl` is replaced by a stand-in that records how it was called.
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

# env_file CONTENT... writes a new env file and prints its path.
env_file() {
  local file
  file="$(mktemp "$WORK/env.XXXXXX")"
  printf '%s\n' "$@" >"$file"
  printf '%s\n' "$file"
}

# A stand-in for curl. It records its arguments, prints STUB_CURL_CODE as the
# status code and ends with STUB_CURL_EXIT.
BIN="$WORK/bin"
CURL_LOG="$WORK/curl.log"
mkdir -p "$BIN"
cat >"$BIN/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CURL_LOG"
printf '%s' "${STUB_CURL_CODE:-200}"
exit "${STUB_CURL_EXIT:-0}"
STUB
chmod +x "$BIN/curl"
export CURL_LOG

# shellcheck source=scripts/lib/api-auth.sh
source "$SCRIPTS/lib/api-auth.sh"
unset SMF_API_KEY SMF_ENV_FILE

echo "read_env_value"

F="$(env_file 'OTHER=1' 'API_KEY_OPERATOR=abc123' 'LAST=2')"
assert_eq "plain value" "abc123" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file 'API_KEY_OPERATOR=first' 'API_KEY_OPERATOR=second')"
assert_eq "the last line wins" "second" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file 'API_KEY_OPERATOR="quoted value"')"
assert_eq "double quotes" "quoted value" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file "API_KEY_OPERATOR='single'")"
assert_eq "single quotes" "single" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file 'API_KEY_OPERATOR=abc123   # a note')"
assert_eq "comment after the value" "abc123" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file 'API_KEY_OPERATOR="abc # kept"')"
assert_eq "hash inside quotes" "abc # kept" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(mktemp "$WORK/env.XXXXXX")"
printf 'API_KEY_OPERATOR=abc123\r\n' >"$F"
assert_eq "windows line ending" "abc123" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file 'export API_KEY_OPERATOR=abc123')"
assert_eq "export prefix" "abc123" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file 'API_KEY_OPERATOR=abc=def==')"
assert_eq "equals signs in the value" "abc=def==" "$(read_env_value API_KEY_OPERATOR "$F")"

F="$(env_file 'API_KEY_OPERATOR_OLD=old' 'XAPI_KEY_OPERATOR=other')"
read_env_value API_KEY_OPERATOR "$F" >/dev/null
assert_eq "a longer or prefixed name is another variable" "1" "$?"

F="$(env_file '# API_KEY_OPERATOR=abc123')"
read_env_value API_KEY_OPERATOR "$F" >/dev/null
assert_eq "a commented line is not a value" "1" "$?"

F="$(env_file 'API_KEY_OPERATOR=')"
read_env_value API_KEY_OPERATOR "$F" >/dev/null
assert_eq "an empty value is missing" "1" "$?"

F="$(env_file 'API_KEY_OPERATOR=""')"
read_env_value API_KEY_OPERATOR "$F" >/dev/null
assert_eq "empty quotes are missing" "1" "$?"

read_env_value API_KEY_OPERATOR "$WORK/does-not-exist" >/dev/null
assert_eq "a missing file" "1" "$?"

echo "api_key"

F="$(env_file 'API_KEY_OPERATOR=op-key' 'API_KEY_ADMIN=ad-key')"
assert_eq "operator by default" "op-key" "$(SMF_ENV_FILE="$F" api_key)"
assert_eq "operator by name" "op-key" "$(SMF_ENV_FILE="$F" api_key operator)"
assert_eq "admin" "ad-key" "$(SMF_ENV_FILE="$F" api_key admin)"
assert_eq "SMF_API_KEY replaces the operator key" "from-env" \
  "$(SMF_ENV_FILE="$F" SMF_API_KEY=from-env api_key operator)"
assert_eq "SMF_API_KEY does not replace the admin key" "ad-key" \
  "$(SMF_ENV_FILE="$F" SMF_API_KEY=from-env api_key admin)"
assert_eq "SMF_API_KEY works without an env file" "from-env" \
  "$(SMF_ENV_FILE="$WORK/does-not-exist" SMF_API_KEY=from-env api_key)"

(SMF_ENV_FILE="$F" api_key root >/dev/null 2>&1)
assert_eq "an unknown key name" "2" "$?"

echo "require_api_key"

OUT="$(SMF_ENV_FILE="$F" bash -c "source '$SCRIPTS/lib/api-auth.sh'; require_api_key; printf '%s' \"\$T\"")"
assert_eq "sets the header" "Authorization: Bearer op-key" "$OUT"

OUT="$(SMF_ENV_FILE="$WORK/does-not-exist" bash -c "source '$SCRIPTS/lib/api-auth.sh'; require_api_key; echo reached" 2>&1)"
assert_eq "stops without a key" "1" "$?"
assert_contains "says how to create the keys" "$OUT" "setup-api-keys.sh"
assert_not_contains "does not go on" "$OUT" "reached"

echo "require_api_access"

run_access() {
  PATH="$BIN:$PATH" STUB_CURL_CODE="$1" STUB_CURL_EXIT="${2:-0}" bash -c \
    "source '$SCRIPTS/lib/api-auth.sh'; T='Authorization: Bearer k'; require_api_access; echo reached" 2>&1
}

OUT="$(run_access 401)"
assert_eq "stops on 401" "1" "$?"
assert_contains "says to restart the app" "$OUT" "restart"
assert_not_contains "does not go on after 401" "$OUT" "reached"

OUT="$(run_access 200)"
assert_contains "goes on when the key is accepted" "$OUT" "reached"

OUT="$(run_access 000 7)"
assert_contains "leaves an app that is down to require_api" "$OUT" "reached"

: >"$CURL_LOG"
run_access 200 >/dev/null
assert_contains "sends the header" "$(cat "$CURL_LOG")" "Authorization: Bearer k"
assert_contains "asks a route that needs a key" "$(cat "$CURL_LOG")" "/api/v1/personas"

echo "api-key.sh"

F="$(env_file 'API_KEY_OPERATOR=op-key' 'API_KEY_ADMIN=ad-key')"
assert_eq "prints the operator key" "op-key" "$(SMF_ENV_FILE="$F" "$SCRIPTS/api-key.sh")"
assert_eq "prints the admin key" "ad-key" "$(SMF_ENV_FILE="$F" "$SCRIPTS/api-key.sh" admin)"

OUT="$(SMF_ENV_FILE="$WORK/does-not-exist" "$SCRIPTS/api-key.sh" 2>&1)"
assert_eq "fails without a key" "1" "$?"
assert_contains "says how to create the keys" "$OUT" "setup-api-keys.sh"

SMF_ENV_FILE="$F" "$SCRIPTS/api-key.sh" root >/dev/null 2>&1
assert_eq "fails on an unknown key name" "2" "$?"

echo "setup-api-keys.sh"

OUT="$(SMF_ENV_FILE="$WORK/does-not-exist" "$SCRIPTS/setup-api-keys.sh" 2>&1)"
assert_eq "fails without an env file" "1" "$?"
assert_contains "says how to create the env file" "$OUT" ".env.example"

# Empty lines are filled in place, and the other lines are left alone.
F="$(env_file '# top' 'PORT=3000' 'API_KEY_OPERATOR=' 'API_KEY_ADMIN=' 'NEGATIVE=a, b # c' 'MCP_HTTP_KEY=' 'LAST=1')"
OUT="$(SMF_ENV_FILE="$F" "$SCRIPTS/setup-api-keys.sh" 2>&1)"
assert_eq "succeeds" "0" "$?"
OP="$(read_env_value API_KEY_OPERATOR "$F")"
AD="$(read_env_value API_KEY_ADMIN "$F")"
MK="$(read_env_value MCP_HTTP_KEY "$F")"
[[ "$OP" =~ ^[0-9a-f]{64}$ ]] && pass || fail "operator key is not 64 hexadecimal characters: $OP"
[[ "$AD" =~ ^[0-9a-f]{64}$ ]] && pass || fail "admin key is not 64 hexadecimal characters: $AD"
[[ "$MK" =~ ^[0-9a-f]{64}$ ]] && pass || fail "MCP key is not 64 hexadecimal characters: $MK"
[ "$OP" != "$AD" ] && pass || fail "the two keys are the same"
[ "$MK" != "$OP" ] && [ "$MK" != "$AD" ] && pass || fail "the MCP key is the same as a key of the API"
assert_not_contains "does not print the operator key" "$OUT" "$OP"
assert_not_contains "does not print the admin key" "$OUT" "$AD"
assert_not_contains "does not print the MCP key" "$OUT" "$MK"
assert_contains "says to restart the app" "$OUT" "Restart the app"
assert_contains "says what reads the MCP key" "$OUT" "mcp-server.sh --http"
assert_eq "keeps the number of lines" "7" "$(wc -l <"$F" | tr -d ' ')"
assert_eq "keeps the first line" "# top" "$(sed -n 1p "$F")"
assert_eq "keeps the line before" "PORT=3000" "$(sed -n 2p "$F")"
assert_eq "fills the operator line in place" "API_KEY_OPERATOR=$OP" "$(sed -n 3p "$F")"
assert_eq "fills the admin line in place" "API_KEY_ADMIN=$AD" "$(sed -n 4p "$F")"
assert_eq "keeps a line with special characters" "NEGATIVE=a, b # c" "$(sed -n 5p "$F")"
assert_eq "fills the MCP line in place" "MCP_HTTP_KEY=$MK" "$(sed -n 6p "$F")"
assert_eq "keeps the last line" "LAST=1" "$(sed -n 7p "$F")"

# A second run changes nothing.
BEFORE="$(cksum <"$F")"
OUT="$(SMF_ENV_FILE="$F" "$SCRIPTS/setup-api-keys.sh" 2>&1)"
assert_eq "a second run succeeds" "0" "$?"
assert_eq "a second run changes nothing" "$BEFORE" "$(cksum <"$F")"
assert_contains "a second run says so" "$OUT" "already set"
assert_not_contains "a second run does not ask for a restart" "$OUT" "Restart the app"

# An env file made before the MCP key existed gets it, and the app is left alone.
F="$(env_file 'API_KEY_OPERATOR=keep-this-operator-key-as-it-is-0001' 'API_KEY_ADMIN=keep-this-admin-key-as-it-is-00000001')"
OUT="$(SMF_ENV_FILE="$F" "$SCRIPTS/setup-api-keys.sh" 2>&1)"
assert_eq "keeps the operator key" "keep-this-operator-key-as-it-is-0001" "$(read_env_value API_KEY_OPERATOR "$F")"
assert_eq "keeps the admin key" "keep-this-admin-key-as-it-is-00000001" "$(read_env_value API_KEY_ADMIN "$F")"
[[ "$(read_env_value MCP_HTTP_KEY "$F")" =~ ^[0-9a-f]{64}$ ]] && pass || fail "the MCP key was not added"
assert_contains "says the MCP key was created" "$OUT" "MCP_HTTP_KEY created"
assert_not_contains "does not ask to restart the app for it" "$OUT" "Restart the app"

# Only the missing key is created.
F="$(env_file 'API_KEY_OPERATOR=keep-this-operator-key-as-it-is-0001')"
SMF_ENV_FILE="$F" "$SCRIPTS/setup-api-keys.sh" >/dev/null 2>&1
assert_eq "keeps an existing key" "keep-this-operator-key-as-it-is-0001" "$(read_env_value API_KEY_OPERATOR "$F")"
[[ "$(read_env_value API_KEY_ADMIN "$F")" =~ ^[0-9a-f]{64}$ ]] && pass || fail "the missing admin key was not created"

# The keys are added at the end when the file does not mention them.
F="$(mktemp "$WORK/env.XXXXXX")"
printf 'PORT=3000' >"$F" # no newline at the end
SMF_ENV_FILE="$F" "$SCRIPTS/setup-api-keys.sh" >/dev/null 2>&1
assert_eq "keeps a last line without a newline" "PORT=3000" "$(sed -n 1p "$F")"
assert_eq "adds three lines" "4" "$(wc -l <"$F" | tr -d ' ')"
[[ "$(read_env_value API_KEY_OPERATOR "$F")" =~ ^[0-9a-f]{64}$ ]] && pass || fail "operator key not added at the end"

# When a key is set twice, the line that counts is the one filled.
F="$(env_file 'API_KEY_OPERATOR=' 'API_KEY_OPERATOR=' 'API_KEY_ADMIN=keep-this-admin-key-as-it-is-00000001')"
SMF_ENV_FILE="$F" "$SCRIPTS/setup-api-keys.sh" >/dev/null 2>&1
assert_eq "leaves the earlier line" "API_KEY_OPERATOR=" "$(sed -n 1p "$F")"
[[ "$(sed -n 2p "$F")" =~ ^API_KEY_OPERATOR=[0-9a-f]{64}$ ]] && pass || fail "the last line was not the one filled"

# The permissions of the file are kept.
F="$(env_file 'API_KEY_OPERATOR=' 'API_KEY_ADMIN=')"
chmod 600 "$F"
SMF_ENV_FILE="$F" "$SCRIPTS/setup-api-keys.sh" >/dev/null 2>&1
assert_eq "keeps the file permissions" "600" "$(stat -c '%a' "$F")"
assert_eq "leaves no temporary file" "0" "$(find "$WORK" -name "$(basename "$F").*" | wc -l | tr -d ' ')"

echo "scripts stop before any request when there is no key"

SPEC="$WORK/spec.json"
echo '{}' >"$SPEC"
PROMPTS="$WORK/prompts.txt"
echo 'a prompt' >"$PROMPTS"

# no_key_run NAME COMMAND...
no_key_run() {
  local name="$1" out status
  shift
  : >"$CURL_LOG"
  out="$(PATH="$BIN:$PATH" SMF_ENV_FILE="$WORK/does-not-exist" "$@" 2>&1)"
  status=$?
  assert_eq "$name stops" "1" "$status"
  assert_contains "$name says how to create the keys" "$out" "setup-api-keys.sh"
  assert_eq "$name sends no request" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"
}

no_key_run "generate-video.sh" "$SCRIPTS/generate-video.sh" "a topic"
no_key_run "generate-longform.sh" "$SCRIPTS/generate-longform.sh" "a topic"
no_key_run "run-from-spec.sh" "$SCRIPTS/run-from-spec.sh" "$SPEC"
no_key_run "run-batch.sh" "$SCRIPTS/run-batch.sh" "$PROMPTS"
no_key_run "create-persona.sh" "$SCRIPTS/create-persona.sh" handle "Name" face.png voice.wav

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
