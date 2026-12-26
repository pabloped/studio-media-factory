#!/usr/bin/env bash
# Tests for scripts/e2e.sh: which steps it runs, how it checks a video against
# its narration, and how it reports what passed and what failed.
#
# Run with: npm run check:scripts
#
# Nothing here talks to the app or generates anything. The steps are replaced
# by small functions, and the videos are two seconds of a plain color. The
# checks that need ffmpeg are skipped where it is not installed.
set -uo pipefail

SCRIPTS="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

PASSED=0
FAILED_CHECKS=0

pass() { PASSED=$((PASSED + 1)); }
fail() {
  FAILED_CHECKS=$((FAILED_CHECKS + 1))
  echo "  FAIL: $1" >&2
}

# assert_eq NAME EXPECTED ACTUAL
assert_eq() {
  if [ "$2" = "$3" ]; then pass; else fail "$1: expected '$2', got '$3'"; fi
}

# assert_contains NAME TEXT PART
assert_contains() {
  case "$2" in
    *"$3"*) pass ;;
    *) fail "$1: '$3' not found in: $2" ;;
  esac
}

# assert_not_contains NAME TEXT PART
assert_not_contains() {
  case "$2" in
    *"$3"*) fail "$1: '$3' found in: $2" ;;
    *) pass ;;
  esac
}

# A stand-in for curl that records that it was called: the calls below that
# only describe what would run must not reach it.
BIN="$WORK/bin"
CURL_LOG="$WORK/curl.log"
mkdir -p "$BIN"
printf '#!/usr/bin/env bash\necho called >>"%s"\n' "$CURL_LOG" >"$BIN/curl"
chmod +x "$BIN/curl"
: >"$CURL_LOG"

echo "e2e.sh says which steps there are, and runs nothing when asked only to describe"

OUT="$(PATH="$BIN:$PATH" "$SCRIPTS/e2e.sh" --list 2>&1)"
assert_eq "--list: exit code" "0" "$?"
assert_eq "--list: eleven steps" "11" "$(printf '%s\n' "$OUT" | wc -l | tr -d ' ')"
for STEP in code services image video-scene video-face video-long video-spec agent-ask agent-video mcp-http batch; do
  assert_contains "--list: names $STEP" "$OUT" "$STEP"
done

# The names of the steps a dry run would run, on one line.
planned() { printf '%s\n' "$1" | sed 1d | awk '{print $1}' | tr '\n' ' ' | sed 's/ $//'; }

OUT="$(DRY_RUN=1 PERSONA=nova E2E_DIR="$WORK/never" PATH="$BIN:$PATH" "$SCRIPTS/e2e.sh" 2>&1)"
assert_eq "dry run: exit code" "0" "$?"
assert_contains "dry run: names the persona" "$OUT" "persona 'nova'"
assert_eq "dry run: every step, in order" \
  "code services image video-scene video-face video-long video-spec agent-ask agent-video mcp-http batch" \
  "$(planned "$OUT")"
assert_eq "dry run: calls nothing" "0" "$(wc -l <"$CURL_LOG" | tr -d ' ')"
assert_eq "dry run: writes no logs" "no" "$([ -e "$WORK/never" ] && echo yes || echo no)"

OUT="$(DRY_RUN=1 "$SCRIPTS/e2e.sh" --quick 2>&1)"
assert_eq "--quick: without the three slowest steps" \
  "code services image video-scene video-long agent-ask agent-video mcp-http" "$(planned "$OUT")"

OUT="$(DRY_RUN=1 "$SCRIPTS/e2e.sh" mcp-http image 2>&1)"
assert_eq "chosen steps: only those, in the order given" "mcp-http image" "$(planned "$OUT")"

OUT="$("$SCRIPTS/e2e.sh" no-such-step 2>&1)"
assert_eq "unknown step: exit code" "2" "$?"
assert_contains "unknown step: lists the steps" "$OUT" "The steps are: code services"
OUT="$("$SCRIPTS/e2e.sh" --fast 2>&1)"
assert_eq "unknown option: exit code" "2" "$?"

# The functions of the script, to call them one by one.
# shellcheck source=../e2e.sh
source "$SCRIPTS/e2e.sh"

echo "e2e.sh finds the video a generation script named"

LOG="$WORK/gen.log"
cat >"$LOG" <<'LOGEND'
"storagePath": "tenants/t_1/personas/p_1/r_1/composite/cmp_0a1b.mp4"
==> Video ready:
-rw-r--r-- 1 me me 1.5M Dec 26 17:44 /videos/tenants/t_1/personas/p_1/r_1/subtitle/sub_9f8e.mp4
/videos/tenants/t_1/personas/p_1/r_1/subtitle/sub_9f8e.mp4: ISO Media, MP4 Base Media v1
LOGEND
assert_eq "takes the absolute path, not the one inside the storage" \
  "/videos/tenants/t_1/personas/p_1/r_1/subtitle/sub_9f8e.mp4" "$(video_path_in "$LOG")"
: >"$LOG"
assert_eq "nothing when the script named no video" "" "$(video_path_in "$LOG")"

if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  echo "e2e.sh checks a video against its own narration"

  RUN="$WORK/storage/tenants/t_1/personas/p_1/r_1"
  mkdir -p "$RUN/subtitle" "$RUN/voice"
  MP4="$RUN/subtitle/sub_9f8e.mp4"
  ffmpeg -v error -y -f lavfi -i color=red:s=64x64:d=3 -pix_fmt yuv420p "$MP4"
  sound() { ffmpeg -v error -y -f lavfi -i "sine=frequency=440:duration=$1" "$RUN/voice/aud_1.wav"; }

  sound 2.8
  OUT="$(verify_video "$MP4")"
  assert_eq "a video as long as its narration: passes" "0" "$?"
  assert_contains "says both lengths" "$OUT" "video 3.0 s, narration 2.8 s"

  # What the long video did before the scenes were fitted to the voice.
  sound 6
  OUT="$(verify_video "$MP4")"
  assert_eq "a video shorter than its narration: fails" "1" "$?"
  assert_contains "says the narration is cut" "$OUT" "the narration is cut: video 3.0 s, narration 6.0 s"

  rm -f "$RUN/voice/aud_1.wav"
  OUT="$(verify_video "$MP4")"
  assert_eq "no narration file to compare: passes" "0" "$?"
  assert_contains "and says so" "$OUT" "no narration file"

  OUT="$(verify_video "$RUN/subtitle/sub_missing.mp4")"
  assert_eq "no video file: fails" "1" "$?"
  assert_contains "names the path" "$OUT" "no video file at"
  OUT="$(verify_video "")"
  assert_eq "no path at all: fails" "1" "$?"

  printf 'not a video' >"$RUN/subtitle/sub_bad0.mp4"
  OUT="$(verify_video "$RUN/subtitle/sub_bad0.mp4")"
  assert_eq "a file that is not a video: fails" "1" "$?"

  echo "e2e.sh runs a generation script with FACE and checks the video it names"

  sound 2
  cat >"$BIN/fake-generate" <<FAKE
#!/usr/bin/env bash
echo "FACE=\${FACE:-unset} topic=\$1"
echo "$MP4"
exit \${FAKE_EXIT:-0}
FAKE
  chmod +x "$BIN/fake-generate"
  E2E_DIR="$WORK/logs"
  mkdir -p "$E2E_DIR"
  OUT="$(FACE=off video_step fake "$BIN/fake-generate" "a topic")"
  assert_eq "passes" "0" "$?"
  assert_contains "the script sees FACE" "$OUT" "FACE=off topic=a topic"
  assert_contains "ends with the detail of the video" "$(printf '%s\n' "$OUT" | tail -n 1)" "video 3.0 s, narration 2.0 s"
  OUT="$(FAKE_EXIT=3 video_step fake "$BIN/fake-generate" "a topic")"
  assert_eq "a script that ends with an error: fails" "1" "$?"
  assert_contains "and says so" "$OUT" "the script ended with an error"
else
  echo "(ffmpeg is not installed: the checks of a video against its narration are skipped)"
fi

echo "e2e.sh goes on after a step that fails, and reports each one"

E2E_DIR="$WORK/run"
mkdir -p "$E2E_DIR"
step_code() { echo "building"; echo "all fine"; }
step_services() { echo "the app is not answering"; return 1; }
step_image() { needs_services || return $?; echo "must not get here"; }
step_mcp_http() { echo "skipped: not set up"; return 77; }
RESULTS=()
FAILED=0
OUT="$(
  for name in code services image mcp-http; do run_step "$name"; done
  print_summary
  echo "failed=$FAILED services=$SERVICES_OK"
)"
assert_contains "a step that passes" "$OUT" "PASS  code"
assert_contains "with its last line as the detail" "$OUT" "all fine"
assert_contains "a step that fails" "$OUT" "FAIL  services"
assert_contains "a step that needs the services is skipped after that" "$OUT" "SKIP  image"
assert_not_contains "and does not run" "$OUT" "must not get here"
assert_contains "a step that skips itself" "$OUT" "SKIP  mcp-http"
assert_contains "counts the failures, and not the skipped steps" "$OUT" "failed=1 services=no"
assert_contains "the summary says how many failed" "$OUT" "1 step(s) failed"
assert_eq "each step has its log" "building" "$(head -n 1 "$E2E_DIR/code.log")"

step_services() { echo "ready"; }
step_image() { needs_services || return $?; echo "image saved"; }
RESULTS=()
FAILED=0
SERVICES_OK=unknown
OUT="$(
  for name in services image; do run_step "$name"; done
  print_summary
)"
assert_contains "with the services up, the next step runs" "$OUT" "PASS  image"
assert_contains "the summary says every step passed" "$OUT" "Every step that ran passed"

echo ""
echo "$PASSED passed, $FAILED_CHECKS failed"
[ "$FAILED_CHECKS" -eq 0 ]
