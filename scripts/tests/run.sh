#!/usr/bin/env bash
# Checks for the shell scripts and for how the API keys are handled.
#
# Run with: npm run check:scripts
#
#   1. Every shell script parses.
#   2. No script or guide sends the role list the old placeholder login took.
#   3. No file in the repository holds a real API key.
#   4. .env.example declares the keys and leaves them empty.
#   5. No script prints an API key in a message.
#   6. The tests in scripts/tests pass.
#
# Nothing here needs the app, Docker or a GPU.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

FAILED=0
problem() {
  FAILED=$((FAILED + 1))
  echo "FAIL: $1" >&2
}

echo "==> 1. Shell scripts parse"
COUNT=0
while IFS= read -r file; do
  COUNT=$((COUNT + 1))
  bash -n "$file" || problem "syntax error in $file"
done < <(git ls-files '*.sh')
echo "    $COUNT scripts"

echo "==> 2. No placeholder login in scripts or guides"
# The development log keeps the history, and the tests send the old value on
# purpose to check that it is refused.
OLD="$(git grep -n -E 'Bearer default(:|[^A-Za-z0-9_-]|$)' -- \
  '*.sh' '*.md' '*.yml' '*.yaml' '*.json' \
  ':!docs/development-log.md' ':!scripts/tests/' ':!CHANGELOG.md' || true)"
if [ -n "$OLD" ]; then
  problem "these lines still send a role list in place of an API key:"
  echo "$OLD" >&2
fi

echo "==> 3. No API key in the repository"
# A real key is 64 hexadecimal characters. The fixtures of the tests are
# short and say what they are.
KEYS="$(git grep -n -I -E '(API_KEY_(OPERATOR|ADMIN)|MCP_HTTP_KEY)["'"'"']?[[:space:]]*[=:][[:space:]]*["'"'"']?[0-9a-fA-F]{32,}' || true)"
if [ -n "$KEYS" ]; then
  problem "these lines look like a real API key:"
  echo "$KEYS" | cut -c1-80 >&2
fi
if git ls-files --error-unmatch .env >/dev/null 2>&1; then
  problem ".env is tracked by git. It holds the keys and must stay out of the repository"
fi

echo "==> 4. .env.example declares the keys, empty"
for NAME in API_KEY_OPERATOR API_KEY_ADMIN MCP_HTTP_KEY; do
  LINES="$(grep -c -E "^${NAME}=" .env.example || true)"
  [ "$LINES" = "1" ] || problem ".env.example must declare $NAME once, found $LINES"
  grep -q -E "^${NAME}=$" .env.example || problem "$NAME must be empty in .env.example"
done

echo "==> 5. No script prints an API key"
# A message that shows a command to copy names ./scripts/api-key.sh, and does
# not hold the key: what a script prints ends up in pasted logs. The two files
# left out are the ones whose job is to hand the key to a command.
PRINTED="$(git grep -n -E '^[[:space:]]*(echo|printf)[[:space:]].*\$\{?(T|KEY|SMF_API_KEY|API_KEY_OPERATOR|API_KEY_ADMIN|MCP_HTTP_KEY)\}?([^A-Za-z0-9_]|$)' -- \
  '*.sh' ':!scripts/tests/' ':!scripts/api-key.sh' ':!scripts/lib/api-auth.sh' || true)"
if [ -n "$PRINTED" ]; then
  problem "these lines print an API key:"
  echo "$PRINTED" >&2
fi

echo "==> 6. Tests"
for test in scripts/tests/*.test.sh; do
  echo "--- $test"
  bash "$test" || problem "$test"
done

echo ""
if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED check(s) failed" >&2
  exit 1
fi
echo "All script checks passed"
