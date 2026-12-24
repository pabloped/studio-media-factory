#!/usr/bin/env bash
# Sourced by the scripts that send requests to the app.
#
# require_api_key sets T, the Authorization header the scripts send, or stops
# the script with a message when there is no key.
#
# The key is looked up in this order:
#   1. SMF_API_KEY, when it is set in this terminal.
#   2. API_KEY_OPERATOR in the .env file at the root of the repository.
#
# SMF_ENV_FILE points the scripts at another env file.

_api_auth_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Prints the path of the env file the scripts read.
api_env_file() {
  printf '%s\n' "${SMF_ENV_FILE:-$_api_auth_dir/../../.env}"
}

# read_env_value NAME [FILE]
# Prints the value of NAME in the env file. If the line appears more than
# once, the last one is used. Surrounding quotes, a comment after the value
# and a trailing carriage return are dropped. Fails when the file or the
# value is missing.
read_env_value() {
  local name="$1" file="${2:-}" line value
  [ -n "$file" ] || file="$(api_env_file)"
  [ -f "$file" ] || return 1
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${name}=" "$file" | tail -n 1 || true)"
  [ -n "$line" ] || return 1
  value="${line#*=}"
  value="${value%$'\r'}"
  case "$value" in
    \"*)
      value="${value#\"}"
      value="${value%%\"*}"
      ;;
    \'*)
      value="${value#\'}"
      value="${value%%\'*}"
      ;;
    *)
      value="${value%%[[:space:]]#*}"
      value="${value#"${value%%[![:space:]]*}"}"
      value="${value%"${value##*[![:space:]]}"}"
      ;;
  esac
  [ -n "$value" ] || return 1
  printf '%s\n' "$value"
}

# api_key [operator|admin]
# Prints the key. SMF_API_KEY replaces the operator key only.
api_key() {
  local role="${1:-operator}"
  case "$role" in
    operator)
      if [ -n "${SMF_API_KEY:-}" ]; then
        printf '%s\n' "$SMF_API_KEY"
        return 0
      fi
      read_env_value API_KEY_OPERATOR
      ;;
    admin)
      read_env_value API_KEY_ADMIN
      ;;
    *)
      echo "unknown key '$role': use operator or admin" >&2
      return 2
      ;;
  esac
}

# Sets T, or stops the script when there is no operator key.
require_api_key() {
  local key
  if ! key="$(api_key operator)"; then
    echo "No API key found in $(api_env_file)." >&2
    echo "Create the keys with: ./scripts/setup-api-keys.sh" >&2
    echo "Then restart the app, which reads them when it starts." >&2
    exit 1
  fi
  # shellcheck disable=SC2034  # T is used by the script that sources this file
  T="Authorization: Bearer $key"
}

# require_api_access [BASE]
# Stops the script when the app refuses the key in T. That happens when the
# keys in .env changed and the app was not restarted. BASE is the address of
# the app, without /api/v1. It defaults to http://localhost:3000.
require_api_access() {
  local base="${1:-http://localhost:3000}" code
  code="$(curl -s -o /dev/null --max-time 10 -w '%{http_code}' -H "$T" "$base/api/v1/personas" || true)"
  if [ "$code" = "401" ]; then
    echo "The app at $base refused the API key." >&2
    echo "It reads the keys when it starts: restart it after changing .env." >&2
    echo "If SMF_API_KEY is set in this terminal, check that it is the current key." >&2
    exit 1
  fi
}
