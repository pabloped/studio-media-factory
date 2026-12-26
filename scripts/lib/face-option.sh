#!/usr/bin/env bash
# Sourced by the scripts that make a video from a topic.
#
# face_option prints what to add to the request for a script, from FACE:
#
#   FACE=off   the persona only narrates. The images are scenes with no
#              person in them, and each one takes a minute or two.
#   FACE=on    the persona appears in the images, with the face of its
#              reference photos. This is also what happens without FACE.
#
# It prints a JSON object to merge into the request: {} or
# {"useIdentity":false}. Any other value of FACE is an error.
face_option() {
  case "${FACE:-}" in
    '') printf '{}\n' ;;
    on) printf '{"useIdentity":true}\n' ;;
    off) printf '{"useIdentity":false}\n' ;;
    *)
      echo "FACE must be 'on' or 'off', got '$FACE'" >&2
      return 2
      ;;
  esac
}
