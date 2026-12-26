#!/usr/bin/env bash
# Tests for scripts/mcp-server.sh, the script an MCP client runs.
#
# Run with: npm run check:scripts
#
# Nothing here starts the real server. `node` is replaced by a stand-in that
# records what it was given, and the keys come from files in a temporary
# folder.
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

OPERATOR="operator-key-for-the-launcher-test-0001"
ADMIN="admin-key-for-the-launcher-test-00000002"
HTTP="mcp-http-key-for-the-launcher-test-00003"

ENV_FILE="$WORK/env"
printf '%s\n' "API_KEY_OPERATOR=$OPERATOR" "API_KEY_ADMIN=$ADMIN" "MCP_HTTP_KEY=$HTTP" >"$ENV_FILE"
# An env file from before the HTTP transport: the two keys of the API only.
OLD_ENV="$WORK/old-env"
printf '%s\n' "API_KEY_OPERATOR=$OPERATOR" "API_KEY_ADMIN=$ADMIN" >"$OLD_ENV"
EMPTY_ENV="$WORK/empty-env"
printf '%s\n' "OTHER=1" >"$EMPTY_ENV"

MAIN="$WORK/main.js"
: >"$MAIN"

# A stand-in for node. It records its arguments and the variables the server
# reads, and prints one line on standard output as the server would.
BIN="$WORK/bin"
NODE_LOG="$WORK/node.log"
mkdir -p "$BIN"
cat >"$BIN/node" <<'STUB'
#!/usr/bin/env bash
# The launcher asks for the version before it starts the server.
if [ "${1:-}" = "--version" ]; then
  printf '%s\n' "${STUB_NODE_VERSION-v22.0.0}"
  exit 0
fi
{
  printf 'args=%s\n' "$*"
  printf 'SMF_API_KEY=%s\n' "${SMF_API_KEY:-}"
  printf 'SMF_API_URL=%s\n' "${SMF_API_URL:-}"
  printf 'API_KEY_ADMIN=%s\n' "${API_KEY_ADMIN:-}"
  printf 'SMF_MCP_TRANSPORT=%s\n' "${SMF_MCP_TRANSPORT:-}"
  printf 'SMF_MCP_HTTP_KEY=%s\n' "${SMF_MCP_HTTP_KEY:-}"
  printf 'SMF_MCP_PORT=%s\n' "${SMF_MCP_PORT:-}"
} >"$NODE_LOG"
printf '%s\n' '{"jsonrpc":"2.0"}'
STUB
chmod +x "$BIN/node"
export NODE_LOG

# launch [NAME=VALUE...] runs the launcher with the stand-in node first on
# PATH. Standard output goes to $WORK/out and standard error to $WORK/err.
# ARGS holds the arguments of the launcher itself.
ARGS=()
launch() {
  rm -f "$NODE_LOG"
  env -u SMF_API_KEY -u SMF_API_URL -u API_KEY_ADMIN \
    -u SMF_MCP_TRANSPORT -u SMF_MCP_HTTP_KEY -u SMF_MCP_PORT \
    PATH="$BIN:$PATH" SMF_MCP_MAIN="$MAIN" SMF_ENV_FILE="$ENV_FILE" "$@" \
    bash "$SCRIPTS/mcp-server.sh" "${ARGS[@]}" >"$WORK/out" 2>"$WORK/err"
}

echo "mcp-server.sh starts the server with the operator key"

launch
assert_eq "exit code" "0" "$?"
LOG="$(cat "$NODE_LOG" 2>/dev/null)"
assert_contains "runs the built server" "$LOG" "args=$MAIN"
assert_contains "gives it the operator key" "$LOG" "SMF_API_KEY=$OPERATOR"
assert_not_contains "never gives it the admin key" "$LOG" "$ADMIN"
assert_eq "standard output is only what the server writes" '{"jsonrpc":"2.0"}' "$(cat "$WORK/out")"
assert_eq "prints nothing of its own" "" "$(cat "$WORK/err")"
assert_contains "does not turn on the HTTP transport" "$LOG" "SMF_MCP_TRANSPORT="$'\n'
assert_not_contains "does not give it the HTTP key" "$LOG" "$HTTP"

launch SMF_MCP_TRANSPORT=http
assert_contains "ignores a transport left in the terminal" "$(cat "$NODE_LOG" 2>/dev/null)" "SMF_MCP_TRANSPORT="$'\n'

echo "mcp-server.sh does not pass on an admin key from the environment"

launch API_KEY_ADMIN="$ADMIN"
assert_eq "exit code" "0" "$?"
assert_not_contains "admin key removed" "$(cat "$NODE_LOG" 2>/dev/null)" "$ADMIN"

echo "mcp-server.sh takes the key and the address from the environment"

launch SMF_API_KEY="key-from-the-terminal" SMF_API_URL="http://127.0.0.1:4000"
LOG="$(cat "$NODE_LOG" 2>/dev/null)"
assert_contains "SMF_API_KEY wins over .env" "$LOG" "SMF_API_KEY=key-from-the-terminal"
assert_contains "SMF_API_URL is passed on" "$LOG" "SMF_API_URL=http://127.0.0.1:4000"

echo "mcp-server.sh stops when there is no key"

launch SMF_ENV_FILE="$EMPTY_ENV"
assert_eq "exit code" "1" "$?"
assert_eq "does not start the server" "no" "$([ -f "$NODE_LOG" ] && echo yes || echo no)"
assert_eq "writes nothing on standard output" "" "$(cat "$WORK/out")"
assert_contains "says how to create the keys" "$(cat "$WORK/err")" "setup-api-keys.sh"

launch SMF_ENV_FILE="$WORK/no-such-file"
assert_eq "exit code without an env file" "1" "$?"
assert_eq "writes nothing on standard output" "" "$(cat "$WORK/out")"

echo "mcp-server.sh stops when the server is not built"

launch SMF_MCP_MAIN="$WORK/missing/main.js"
assert_eq "exit code" "1" "$?"
assert_eq "does not start the server" "no" "$([ -f "$NODE_LOG" ] && echo yes || echo no)"
assert_eq "writes nothing on standard output" "" "$(cat "$WORK/out")"
ERR="$(cat "$WORK/err")"
assert_contains "says what is missing" "$ERR" "not built"
assert_contains "says how to build it" "$ERR" "npm run build"
assert_not_contains "does not print the key" "$ERR" "$OPERATOR"

echo "mcp-server.sh stops when Node.js is too old"

for OLD in v12.22.9 v18.19.1 v19.9.0 "" "not-a-version"; do
  launch STUB_NODE_VERSION="$OLD"
  assert_eq "exit code for '$OLD'" "1" "$?"
  assert_eq "does not start the server with '$OLD'" "no" "$([ -f "$NODE_LOG" ] && echo yes || echo no)"
  assert_eq "writes nothing on standard output with '$OLD'" "" "$(cat "$WORK/out")"
done
launch STUB_NODE_VERSION="v12.22.9"
ERR="$(cat "$WORK/err")"
assert_contains "says which version is needed" "$ERR" "Node.js 20 or later"
assert_contains "says which version it found" "$ERR" "v12.22.9"
assert_contains "says where it found it" "$ERR" "$BIN/node"
assert_contains "points to the guide" "$ERR" "docs/setup/mcp-server.md"
assert_not_contains "does not print the key" "$ERR" "$OPERATOR"

for NEW in v20.0.0 v22.24.0 v24.1.0; do
  launch STUB_NODE_VERSION="$NEW"
  assert_eq "starts with $NEW" "0" "$?"
done

echo "mcp-server.sh --http starts the server on HTTP, with a key of its own"

ARGS=(--http)
launch SMF_MCP_PORT=4100
assert_eq "exit code" "0" "$?"
LOG="$(cat "$NODE_LOG" 2>/dev/null)"
assert_contains "runs the built server" "$LOG" "args=$MAIN"
assert_contains "turns on the HTTP transport" "$LOG" "SMF_MCP_TRANSPORT=http"
assert_contains "gives it the HTTP key from the env file" "$LOG" "SMF_MCP_HTTP_KEY=$HTTP"
assert_contains "still gives it the operator key" "$LOG" "SMF_API_KEY=$OPERATOR"
assert_contains "passes the port on" "$LOG" "SMF_MCP_PORT=4100"
assert_not_contains "never gives it the admin key" "$LOG" "$ADMIN"
assert_eq "prints nothing of its own" "" "$(cat "$WORK/err")"

launch SMF_MCP_HTTP_KEY="http-key-from-the-terminal"
assert_contains "SMF_MCP_HTTP_KEY wins over .env" "$(cat "$NODE_LOG" 2>/dev/null)" "SMF_MCP_HTTP_KEY=http-key-from-the-terminal"

launch SMF_ENV_FILE="$OLD_ENV"
assert_eq "exit code without an HTTP key" "1" "$?"
assert_eq "does not start the server" "no" "$([ -f "$NODE_LOG" ] && echo yes || echo no)"
ERR="$(cat "$WORK/err")"
assert_contains "names the missing key" "$ERR" "MCP_HTTP_KEY"
assert_contains "says how to create it" "$ERR" "setup-api-keys.sh"
assert_not_contains "does not print the operator key" "$ERR" "$OPERATOR"

echo "mcp-server.sh refuses an argument it does not know"

ARGS=(--sse)
launch
assert_eq "exit code" "2" "$?"
assert_eq "does not start the server" "no" "$([ -f "$NODE_LOG" ] && echo yes || echo no)"
assert_eq "writes nothing on standard output" "" "$(cat "$WORK/out")"
assert_contains "prints the usage" "$(cat "$WORK/err")" "[--http]"

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
