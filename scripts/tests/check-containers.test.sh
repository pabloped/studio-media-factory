#!/usr/bin/env bash
# Tests for scripts/check-containers.sh.
#
# Run with: npm run check:scripts
#
# Docker is replaced by a stand-in. The folders are real ones in a temporary
# folder, and the stand-in answers with the inode a container would see.
set -uo pipefail

SCRIPTS="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

PASSED=0
FAILED=0
pass() { PASSED=$((PASSED + 1)); }
fail() {
  FAILED=$((FAILED + 1))
  echo "  FAIL: $1" >&2
}
assert_eq() {
  if [ "$2" = "$3" ]; then pass; else fail "$1: expected '$2', got '$3'"; fi
}
assert_contains() {
  case "$2" in *"$3"*) pass ;; *) fail "$1: '$3' not found in: $2" ;; esac
}
assert_not_contains() {
  case "$2" in *"$3"*) fail "$1: '$3' found in: $2" ;; *) pass ;; esac
}

mkdir -p "$WORK/pg-data" "$WORK/models" "$WORK/output" "$WORK/elsewhere"
PG_INODE="$(stat -c %i "$WORK/pg-data")"
MODELS_INODE="$(stat -c %i "$WORK/models")"
OUTPUT_INODE="$(stat -c %i "$WORK/output")"
OTHER_INODE="$(stat -c %i "$WORK/elsewhere")"

# The stand-in reads what to answer from files in $STUB:
#   info      exists when Docker can be reached
#   names     the containers that are running
#   mounts-N  the "source|destination" lines of container N
#   inode-N-D the inode container N sees at destination D (slashes as _)
BIN="$WORK/bin"
STUB="$WORK/stub"
mkdir -p "$BIN" "$STUB"
cat >"$BIN/docker" <<'STUBEOF'
#!/usr/bin/env bash
case "$1" in
  info) [ -f "$STUB/info" ] ;;
  ps) cat "$STUB/names" 2>/dev/null ;;
  inspect) cat "$STUB/mounts-${*: -1}" 2>/dev/null ;;
  exec) cat "$STUB/inode-$2-$(printf '%s' "${*: -1}" | tr '/' '_')" 2>/dev/null ;;
esac
STUBEOF
chmod +x "$BIN/docker"
export STUB

# sees CONTAINER DESTINATION INODE: what the container sees at that folder.
sees() { printf '%s\n' "$3" >"$STUB/inode-$1-$(printf '%s' "$2" | tr '/' '_')"; }

reset() {
  rm -f "$STUB"/*
  : >"$STUB/info"
  printf '%s\n' aivg-postgres aivg-comfyui other-project >"$STUB/names"
  printf '%s\n' "$WORK/pg-data|/var/lib/data" >"$STUB/mounts-aivg-postgres"
  printf '%s\n' "$WORK/models|/models" "$WORK/output|/output" >"$STUB/mounts-aivg-comfyui"
  sees aivg-postgres /var/lib/data "$PG_INODE"
  sees aivg-comfyui /models "$MODELS_INODE"
  sees aivg-comfyui /output "$OUTPUT_INODE"
}

check() {
  OUT="$(PATH="$BIN:$PATH" bash "$SCRIPTS/check-containers.sh" 2>&1)"
  STATUS=$?
}

echo "check-containers.sh passes when every container sees its folders"

reset
check
assert_eq "exit code" "0" "$STATUS"
assert_contains "names each container" "$OUT" "ok     aivg-postgres (1 folders)"
assert_contains "counts the folders" "$OUT" "ok     aivg-comfyui (2 folders)"
assert_not_contains "leaves the containers of other projects alone" "$OUT" "other-project"
assert_not_contains "asks for no restart" "$OUT" "docker restart"

echo "check-containers.sh finds a container that sees another folder"

reset
sees aivg-postgres /var/lib/data "$OTHER_INODE"
check
assert_eq "exit code" "1" "$STATUS"
assert_contains "names the container" "$OUT" "WRONG  aivg-postgres"
assert_contains "names the folder" "$OUT" "does not see $WORK/pg-data"
assert_contains "the good one stays good" "$OUT" "ok     aivg-comfyui"
assert_contains "says the files are intact" "$OUT" "Your files are intact"
assert_contains "gives the command, for that container only" "$OUT" "docker restart aivg-postgres"
assert_not_contains "does not restart the good one" "$OUT" "docker restart aivg-postgres aivg-comfyui"

echo "check-containers.sh finds one wrong folder among several, and a folder the container lacks"

reset
sees aivg-comfyui /output "$OTHER_INODE"
rm -f "$STUB/inode-aivg-postgres-_var_lib_data"
check
assert_eq "exit code" "1" "$STATUS"
assert_contains "the folder that is wrong" "$OUT" "aivg-comfyui: does not see $WORK/output"
assert_not_contains "not the one that is right" "$OUT" "does not see $WORK/models"
assert_contains "a folder missing in the container counts" "$OUT" "WRONG  aivg-postgres"
assert_contains "restarts both" "$OUT" "docker restart aivg-postgres aivg-comfyui"

echo "check-containers.sh says so when a folder is missing on this computer"

reset
printf '%s\n' "$WORK/no-such-folder|/models" >"$STUB/mounts-aivg-comfyui"
check
assert_eq "exit code" "1" "$STATUS"
assert_contains "names it" "$OUT" "$WORK/no-such-folder does not exist on this computer"

echo "check-containers.sh with nothing running, and without Docker"

reset
printf '%s\n' other-project >"$STUB/names"
check
assert_eq "nothing running: exit code" "0" "$STATUS"
assert_contains "nothing running: says so" "$OUT" "No container of the project is running"

reset
rm -f "$STUB/info"
check
assert_eq "no Docker: exit code" "2" "$STATUS"
assert_contains "no Docker: says so" "$OUT" "Docker is not running"

echo ""
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
