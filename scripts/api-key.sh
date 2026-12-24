#!/usr/bin/env bash
# Print an API key, to use in a request you write by hand.
#
# Usage:
#   ./scripts/api-key.sh            # the operator key
#   ./scripts/api-key.sh admin      # the admin key
#
# Example:
#   KEY=$(./scripts/api-key.sh)
#   curl -s -H "Authorization: Bearer $KEY" http://localhost:3000/api/v1/personas
#
# The keys are in the .env file at the root of the repository. Create them
# with ./scripts/setup-api-keys.sh.
set -euo pipefail

source "$(cd "$(dirname "$0")" && pwd)/lib/api-auth.sh"

ROLE="${1:-operator}"
STATUS=0
KEY="$(api_key "$ROLE")" || STATUS=$?
if [ "$STATUS" -eq 2 ]; then
  exit 2
fi
if [ "$STATUS" -ne 0 ]; then
  echo "No $ROLE key found in $(api_env_file)." >&2
  echo "Create the keys with: ./scripts/setup-api-keys.sh" >&2
  exit 1
fi
printf '%s\n' "$KEY"
