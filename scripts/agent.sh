#!/usr/bin/env bash
# Give the agent a goal in plain words and follow what it does.
#
# The agent is a language model that works on the goal by calling the tools of
# the app: it picks a persona, writes the script, starts the video, waits for
# it and reports the file. See docs/setup/agent.md.
#
# Usage:
#   ./scripts/agent.sh "make a 30-second video about walking every day, narrated by mara"
#
# Limits and level of this run, through the environment. Each one can only
# lower what the app allows (AGENT_MAX_STEPS and the others in .env):
#   MAX_STEPS=10 MAX_COST_USD=0.05 LEVEL=create ./scripts/agent.sh "..."
#
# Each step is cut to 160 characters. FULL=1 prints every step whole:
#   FULL=1 ./scripts/agent.sh "..."
#
# Ctrl+C cancels the run. A job it already started keeps going.
#
# Exit code: 0 when the agent finished, 1 when it did not, 2 for a wrong call.
set -euo pipefail

GOAL="${1:?usage: $0 \"<what the agent should do>\"}"

# The API key comes from SMF_API_KEY or from API_KEY_OPERATOR in .env.
source "$(cd "$(dirname "$0")" && pwd)/lib/api-auth.sh"
require_api_key
H='content-type: application/json'
API=http://localhost:3000/api/v1
POLL_SEC="${POLL_SEC:-3}"
# 1 prints each step whole. Anything else cuts it to 160 characters.
if [ "${FULL:-}" = "1" ]; then FULL_STEPS=true; else FULL_STEPS=false; fi

# Stop with a message when the app is not running.
source "$(cd "$(dirname "$0")" && pwd)/lib/require-api.sh"
require_api
require_api_access

BODY=$(jq -cn --arg goal "$GOAL" \
  --arg steps "${MAX_STEPS:-}" --arg cost "${MAX_COST_USD:-}" --arg level "${LEVEL:-}" \
  '{goal: $goal}
   + (if $steps != "" then {maxSteps: ($steps | tonumber)} else {} end)
   + (if $cost != "" then {maxCostUSD: ($cost | tonumber)} else {} end)
   + (if $level != "" then {level: $level} else {} end)') \
  || { echo "MAX_STEPS and MAX_COST_USD must be numbers" >&2; exit 2; }

echo "==> Goal: $GOAL"
TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
CODE=$(curl -s -o "$TMP" -w '%{http_code}' -X POST -H "$T" -H "$H" "$API/agent/runs" -d "$BODY" || echo "000")
if [ "$CODE" != "202" ]; then
  echo "The app did not start the run (HTTP $CODE):" >&2
  # The reason goes to standard error; what jq itself complains about is dropped.
  jq -r '.detail // .' "$TMP" >&2 2>/dev/null || cat "$TMP" >&2
  exit 2
fi
RID=$(jq -r .id "$TMP")
echo "    run=$RID  level=$(jq -r .level "$TMP")  limits=$(jq -c .limits "$TMP")"

# Ctrl+C asks the app to stop the run, then the loop below sees it end.
trap 'echo; echo "==> Cancelling…"; curl -s -o /dev/null -X POST -H "$T" "$API/agent/runs/$RID/cancel" || true' INT

SHOWN=0
while true; do
  curl -s -H "$T" "$API/agent/runs/$RID" -o "$TMP" || { echo "lost the app" >&2; exit 1; }
  # Print the steps that are new since the last look.
  jq -r --argjson from "$SHOWN" --argjson full "$FULL_STEPS" '
    def short: tostring | if ($full | not) and length > 160 then .[0:160] + "…" else . end;
    .steps[$from:][] |
      if .type == "model" then
        "[\(.index)] model: " + (if .text != "" then (.text | short) else "(calls \(.toolCalls | map(.name) | join(", ")))" end)
      else
        "[\(.index)] \(.toolName)(\(.input | tojson | short)) → " + (if .isError then "ERROR: " else "" end) + (.output | short)
      end' "$TMP"
  SHOWN=$(jq '.steps | length' "$TMP")
  STATUS=$(jq -r .status "$TMP")
  [ "$STATUS" != "running" ] && break
  sleep "$POLL_SEC"
done

echo ""
echo "==> $STATUS: $(jq -r '.stopDetail // ""' "$TMP")"
# The app adds the cost of each call as a fraction, and the sum can come with
# a long tail of digits (0.0009060499999999999). Six decimals are a ten
# thousandth of a cent; the zeros at the end are dropped, so nothing is "0".
COST="$(LC_ALL=C printf '%.6f' "$(jq -r '.costUSD // 0' "$TMP")" | sed -E 's/0+$//; s/\.$//')"
jq -r --arg cost "$COST" '"    model calls=\(.stepsUsed)  tokens in=\(.inputTokens) out=\(.outputTokens)  cost=$\($cost)  model=\(.vendor // "-")/\(.model // "-")"' "$TMP"
RESULT=$(jq -r '.result // ""' "$TMP")
if [ -n "$RESULT" ]; then
  echo ""
  echo "$RESULT"
fi
[ "$STATUS" = "succeeded" ]
