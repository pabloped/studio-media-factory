#!/usr/bin/env bash
# Sourced by the scripts that print where a finished file is.
#
# storage_root prints the folder where the app saves images, audio and video:
# LOCAL_ASSET_STORAGE_PATH from this terminal or, when it is not exported
# there, from the .env file at the root of the repository. It prints nothing
# when neither has it.
storage_root() {
  if [ -n "${LOCAL_ASSET_STORAGE_PATH:-}" ]; then
    printf '%s\n' "$LOCAL_ASSET_STORAGE_PATH"
    return 0
  fi
  local env_file
  env_file="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/.env"
  [ -f "$env_file" ] || return 0
  # If the line appears more than once, use the last one. Drop a trailing
  # carriage return and surrounding quotes.
  sed -n 's/^LOCAL_ASSET_STORAGE_PATH=//p' "$env_file" | tail -n 1 \
    | sed -e 's/\r$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}
