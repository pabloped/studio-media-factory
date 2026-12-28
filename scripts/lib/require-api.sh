#!/usr/bin/env bash
# Sourced by the scripts that send requests to the app.
#
# require_api stops the script with a message when the app does not answer.
# Without it, the first `curl -s` fails with no output and `set -e` ends the
# script, so nothing is printed at all.
#
# The argument is the address of the app, without /api/v1. It defaults to
# http://localhost:3000.
require_api() {
  local base="${1:-http://localhost:3000}"
  if ! curl -s -o /dev/null --max-time 5 "$base/healthz"; then
    echo "The app is not answering at $base." >&2
    echo "Start it in another terminal with: npm run dev:all" >&2
    exit 1
  fi
}

# Printed after the message that a persona was not found. A persona that
# existed and is gone usually means the database container was started before
# its folder was available, and sees an empty one.
missing_persona_hint() {
  echo "If it existed before, a container may be seeing an empty folder. Check with: ./scripts/check-containers.sh" >&2
}
