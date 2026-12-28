#!/usr/bin/env bash
# Tests for scripts/agent.sh, which gives the agent a goal and follows it.
#
# Run with: npm run check:scripts
#
# Nothing here talks to the app. `curl` is replaced by a stand-in that answers
# each request from a file and records what it was sent.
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

KEY="operator-key-for-the-agent-script-test-01"
ENV_FILE="$WORK/env"
printf '%s\n' "API_KEY_OPERATOR=$KEY" >"$ENV_FILE"

# The stand-in for curl. It answers the start of a run from start.json and
# each look at the run from poll-1.json, poll-2.json, ..., then poll-last.json.
BIN="$WORK/bin"
STUB_DIR="$WORK/stub"
CURL_LOG="$WORK/curl.log"
mkdir -p "$BIN" "$STUB_DIR"
cat >"$BIN/curl" <<'STUB'
#!/usr/bin/env bash
out=""; fmt=""; url=""; method=GET; data=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w) fmt="$2"; shift 2 ;;
    -X) method="$2"; shift 2 ;;
    -d) data="$2"; shift 2 ;;
    -H | --max-time) shift 2 ;;
    http*) url="$1"; shift ;;
    *) shift ;;
  esac
done
printf '%s %s %s\n' "$method" "$url" "$data" >>"$CURL_LOG"
body=""; code=200
case "$method $url" in
  "POST "*"/agent/runs")
    code="${STUB_START_CODE:-202}"
    body="$(cat "$STUB_DIR/start.json")"
    ;;
  "GET "*"/agent/runs/"*)
    n="$(cat "$STUB_DIR/n" 2>/dev/null || echo 0)"
    n=$((n + 1))
    echo "$n" >"$STUB_DIR/n"
    file="$STUB_DIR/poll-$n.json"
    [ -f "$file" ] || file="$STUB_DIR/poll-last.json"
    body="$(cat "$file")"
    ;;
esac
if [ -n "$out" ] && [ "$out" != "/dev/null" ]; then
  printf '%s' "$body" >"$out"
elif [ -z "$out" ]; then
  printf '%s' "$body"
fi
[ -n "$fmt" ] && printf '%s' "$code"
exit 0
STUB
chmod +x "$BIN/curl"
export CURL_LOG STUB_DIR

MODEL_0='{"index":0,"type":"model","text":"Looking at the personas.","toolCalls":[{"name":"list_personas"}]}'
TOOL_1='{"index":1,"type":"tool","toolName":"list_personas","input":{},"output":"{\"personas\":[{\"handle\":\"mara\"}]}","isError":false}'
MODEL_2='{"index":2,"type":"model","text":"","toolCalls":[{"name":"get_persona"}]}'
TOOL_3='{"index":3,"type":"tool","toolName":"get_persona","input":{"handle":"nobody"},"output":"There is no persona with the handle \"nobody\".","isError":true}'
MODEL_4='{"index":4,"type":"model","text":"There is one persona: mara.","toolCalls":[]}'

# stub_run STATUS writes the answers of a run that ends with STATUS.
stub_run() {
  rm -f "$STUB_DIR"/poll-*.json "$STUB_DIR/n"
  : >"$CURL_LOG"
  echo '{"id":"ar_1","status":"running","level":"create","limits":{"maxSteps":30,"maxCostUSD":0.5,"maxDurationSec":1800}}' >"$STUB_DIR/start.json"
  echo "{\"id\":\"ar_1\",\"status\":\"running\",\"stepsUsed\":1,\"steps\":[$MODEL_0,$TOOL_1]}" >"$STUB_DIR/poll-1.json"
  echo "{\"id\":\"ar_1\",\"status\":\"running\",\"stepsUsed\":2,\"steps\":[$MODEL_0,$TOOL_1,$MODEL_2,$TOOL_3]}" >"$STUB_DIR/poll-2.json"
  echo "{\"id\":\"ar_1\",\"status\":\"$1\",\"stopDetail\":\"$2\",\"result\":\"There is one persona: mara.\",\"stepsUsed\":3,\"inputTokens\":4100,\"outputTokens\":90,\"costUSD\":0.0005,\"vendor\":\"anthropic\",\"model\":\"claude-haiku-5-5\",\"steps\":[$MODEL_0,$TOOL_1,$MODEL_2,$TOOL_3,$MODEL_4]}" >"$STUB_DIR/poll-last.json"
}

# agent [NAME=VALUE...] -- ARGS runs the script. Output in $OUT, code in $STATUS.
agent() {
  local envs=()
  while [ "$1" != "--" ]; do
    envs+=("$1")
    shift
  done
  shift
  OUT="$(env -u SMF_API_KEY -u MAX_STEPS -u MAX_COST_USD -u LEVEL -u FULL \
    PATH="$BIN:$PATH" SMF_ENV_FILE="$ENV_FILE" POLL_SEC=0 "${envs[@]}" \
    "$SCRIPTS/agent.sh" "$@" 2>&1)"
  STATUS=$?
}

echo "agent.sh follows a run to its end"

stub_run succeeded "The model finished."
agent -- "Which personas exist?"
assert_eq "exit code" "0" "$STATUS"
assert_contains "names the run" "$OUT" "run=ar_1"
assert_contains "prints the text of the model" "$OUT" "[0] model: Looking at the personas."
assert_contains "prints a tool call with its result" "$OUT" '[1] list_personas({}) →'
assert_contains "names the tools of a turn without text" "$OUT" "[2] model: (calls get_persona)"
assert_contains "marks a tool error" "$OUT" "[3] get_persona({\"handle\":\"nobody\"}) → ERROR: There is no persona"
assert_contains "prints the status" "$OUT" "==> succeeded: The model finished."
assert_contains "prints the totals" "$OUT" 'model calls=3  tokens in=4100 out=90  cost=$0.0005  model=anthropic/claude-haiku-5-5'
assert_contains "ends with the answer" "$OUT" "There is one persona: mara."
assert_eq "prints each step once" "1" "$(printf '%s\n' "$OUT" | grep -c '^\[0\] model')"
assert_eq "prints the five steps" "5" "$(printf '%s\n' "$OUT" | grep -c '^\[[0-9]\] ')"
assert_not_contains "never prints the key" "$OUT" "$KEY"
assert_contains "sends the goal" "$(cat "$CURL_LOG")" '"goal":"Which personas exist?"'

echo "agent.sh ends with an error when the run does not succeed"

for STATE in failed stopped_steps stopped_cost cancelled; do
  stub_run "$STATE" "It stopped."
  agent -- "x"
  assert_eq "$STATE: exit code" "1" "$STATUS"
  assert_contains "$STATE: prints the status" "$OUT" "==> $STATE: It stopped."
done

echo "agent.sh passes the limits of the run"

stub_run succeeded "ok"
agent MAX_STEPS=5 MAX_COST_USD=0.05 LEVEL=create -- "a goal with \"quotes\""
START="$(grep '^POST .*/agent/runs ' "$CURL_LOG")"
assert_contains "max steps" "$START" '"maxSteps":5'
assert_contains "max cost" "$START" '"maxCostUSD":0.05'
assert_contains "level" "$START" '"level":"create"'
assert_contains "quotes in the goal survive" "$START" '"goal":"a goal with \"quotes\""'

stub_run succeeded "ok"
agent -- "plain"
START="$(grep '^POST .*/agent/runs ' "$CURL_LOG")"
assert_not_contains "no limit unless asked" "$START" "maxSteps"

: >"$CURL_LOG"
agent MAX_STEPS=many -- "x"
assert_eq "a limit that is not a number: exit code" "2" "$STATUS"
assert_eq "a limit that is not a number: starts nothing" "0" "$(grep -c '^POST' "$CURL_LOG" || true)"

echo "agent.sh stops when the app refuses the run"

stub_run succeeded "ok"
echo '{"detail":"Invalid agent run request"}' >"$STUB_DIR/start.json"
agent STUB_START_CODE=400 -- "x"
assert_eq "exit code" "2" "$STATUS"
assert_contains "prints the reason" "$OUT" "Invalid agent run request"
assert_eq "does not poll" "0" "$(grep -c '^GET .*/agent/runs/' "$CURL_LOG" || true)"

echo "agent.sh needs a goal and a key"

agent --
assert_eq "no goal: exit code" "1" "$STATUS"
assert_contains "no goal: usage" "$OUT" "usage:"

: >"$CURL_LOG"
agent SMF_ENV_FILE="$WORK/missing" -- "x"
assert_eq "no key: exit code" "1" "$STATUS"
assert_contains "no key: says how to create it" "$OUT" "setup-api-keys.sh"
assert_eq "no key: sends nothing" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"

echo "agent.sh prints the cost with six decimals at most"

cost_run() {
  stub_run succeeded "The model finished."
  echo "{\"id\":\"ar_1\",\"status\":\"succeeded\",\"stopDetail\":\"The model finished.\",\"result\":\"Done.\",\"stepsUsed\":2,\"inputTokens\":11071,\"outputTokens\":274,\"costUSD\":$1,\"vendor\":\"anthropic\",\"model\":\"claude-haiku-5-5\",\"steps\":[$MODEL_0]}" >"$STUB_DIR/poll-last.json"
}

cost_run 0.0009060499999999999
agent -- "A question."
assert_contains "rounds a sum with a long tail" "$OUT" 'cost=$0.000906  model='
cost_run 0
agent -- "A question."
assert_contains "a run that cost nothing says 0" "$OUT" 'cost=$0  model='
cost_run null
agent -- "A question."
assert_contains "a run with no cost says 0" "$OUT" 'cost=$0  model='
cost_run 1.5
agent -- "A question."
assert_contains "keeps the decimals that matter" "$OUT" 'cost=$1.5  model='

echo "agent.sh cuts a long step, and FULL=1 prints it whole"

LONG="$(printf 'word %.0s' $(seq 1 60))" # 300 characters
LONG_MODEL="{\"index\":4,\"type\":\"model\",\"text\":\"$LONG\",\"toolCalls\":[]}"
long_run() {
  stub_run succeeded "The model finished."
  echo "{\"id\":\"ar_1\",\"status\":\"succeeded\",\"stopDetail\":\"The model finished.\",\"result\":\"Done.\",\"stepsUsed\":3,\"inputTokens\":1,\"outputTokens\":1,\"costUSD\":0,\"steps\":[$MODEL_0,$TOOL_1,$MODEL_2,$TOOL_3,$LONG_MODEL]}" >"$STUB_DIR/poll-last.json"
}

long_run
agent -- "Say something long."
assert_eq "exit code" "0" "$STATUS"
assert_contains "cuts the step at 160 characters" "$OUT" "[4] model: ${LONG:0:160}…"
assert_not_contains "does not print the whole step" "$OUT" "[4] model: $LONG"

long_run
agent FULL=1 -- "Say something long."
assert_eq "FULL=1: exit code" "0" "$STATUS"
assert_contains "FULL=1 prints the whole step" "$OUT" "[4] model: $LONG"
assert_not_contains "FULL=1 adds no cut mark" "$OUT" "…"

long_run
agent FULL=yes -- "Say something long."
assert_not_contains "only FULL=1 turns it on" "$OUT" "[4] model: $LONG"

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
