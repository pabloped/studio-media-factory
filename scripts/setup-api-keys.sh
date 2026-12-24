#!/usr/bin/env bash
# Create the two API keys in .env, when they are not there yet.
#
# Usage:
#   ./scripts/setup-api-keys.sh
#
# It writes API_KEY_OPERATOR and API_KEY_ADMIN, each a random value of 64
# hexadecimal characters. A key that already has a value is left as it is, so
# it is safe to run again. The keys are not printed.
#
# Restart the app afterwards: it reads the keys when it starts.
#
# SMF_ENV_FILE points the script at another env file.
set -euo pipefail

source "$(cd "$(dirname "$0")" && pwd)/lib/api-auth.sh"

ENV_FILE="$(api_env_file)"
[ -f "$ENV_FILE" ] || {
  echo "not found: $ENV_FILE" >&2
  echo "Create it first with: cp .env.example .env" >&2
  exit 1
}

# 32 random bytes as 64 hexadecimal characters.
new_key() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
    echo
  fi
}

# set_key NAME VALUE
# Fills an empty `NAME=` line in place, or adds the line at the end.
set_key() {
  local name="$1" value="$2" tmp
  if grep -qE "^[[:space:]]*(export[[:space:]]+)?${name}=" "$ENV_FILE"; then
    tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
    # Only the last line counts when the app reads the file, so replace that one.
    awk -v name="$name" -v value="$value" '
      { lines[NR] = $0 }
      $0 ~ "^[[:space:]]*(export[[:space:]]+)?" name "=" { last = NR }
      END {
        for (i = 1; i <= NR; i++) {
          if (i == last) print name "=" value; else print lines[i]
        }
      }
    ' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"
    rm -f "$tmp"
  else
    # Start on a new line when the file does not end with one.
    if [ -s "$ENV_FILE" ] && [ -n "$(tail -c 1 "$ENV_FILE")" ]; then
      echo >>"$ENV_FILE"
    fi
    printf '%s=%s\n' "$name" "$value" >>"$ENV_FILE"
  fi
}

CREATED=0
for NAME in API_KEY_OPERATOR API_KEY_ADMIN; do
  if read_env_value "$NAME" "$ENV_FILE" >/dev/null; then
    echo "$NAME is already set, left as it is"
  else
    set_key "$NAME" "$(new_key)"
    echo "$NAME created"
    CREATED=$((CREATED + 1))
  fi
done

if [ "$CREATED" -gt 0 ]; then
  echo ""
  echo "Saved in $ENV_FILE. Restart the app so it reads the new keys."
fi
