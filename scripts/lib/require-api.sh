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
