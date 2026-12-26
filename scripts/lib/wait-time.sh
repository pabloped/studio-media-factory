#!/usr/bin/env bash
# Sourced by the scripts that wait for a video with several shots.
#
# longform_wait_min SHOTS prints how many minutes to wait for a video with
# that many shots: 10 minutes for the voice and the editing, and 5 for each
# shot, with a minimum of 30. On a laptop GPU of 8 GB an image that keeps
# the face of the persona takes 3 to 4 minutes, so 13 shots are about 45.
#
# WAIT_MIN, when it is set to a whole number of minutes, is used instead.
longform_wait_min() {
  local shots="${1:-0}"
  if [ -n "${WAIT_MIN:-}" ]; then
    case "$WAIT_MIN" in
      '' | *[!0-9]* | 0)
        echo "WAIT_MIN must be a whole number of minutes, got '$WAIT_MIN'" >&2
        return 2
        ;;
    esac
    printf '%s\n' "$WAIT_MIN"
    return 0
  fi
  case "$shots" in
    '' | *[!0-9]*) shots=0 ;;
  esac
  local minutes=$((10 + 5 * shots))
  [ "$minutes" -lt 30 ] && minutes=30
  printf '%s\n' "$minutes"
}
