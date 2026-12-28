#!/usr/bin/env bash
# Run every way of using the project against the real models, one after the
# other, and say at the end which ones worked.
#
# It is the check to run before a release. It takes about an hour on a laptop
# GPU of 8 GB and needs nobody: each step writes to its own log, a step that
# fails does not stop the ones after it, and the summary is printed at the end
# and saved next to the logs.
#
# Usage:
#   ./scripts/e2e.sh                     # every step
#   ./scripts/e2e.sh --quick             # without the three slowest steps
#   ./scripts/e2e.sh services image      # only these steps, in this order
#   ./scripts/e2e.sh --list              # the steps, and what each one does
#   DRY_RUN=1 ./scripts/e2e.sh           # say what would run, and run nothing
#
# Before it:
#   - the containers up (infra/*/scripts/start.sh) and the app running
#     (npm run dev:all), as in the README
#   - a persona with a cloned voice. PERSONA names it; the default is "mara"
#   - for the two agent steps, a model that can call tools: see
#     docs/setup/agent.md. Without one those two steps fail and the rest runs
#
# Settings, through the environment:
#   PERSONA   the persona that narrates. Default: mara
#   TOPIC     what the videos are about. Default: why small AI models matter
#   E2E_DIR   where the logs go. Default: tmp/e2e/<date and time>
#
# Exit code: 0 when every step that ran passed, 1 when one failed, 2 for a
# wrong call. The API key comes from SMF_API_KEY or from API_KEY_OPERATOR in
# .env, and is never printed.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPTS="$ROOT/scripts"
PERSONA="${PERSONA:-mara}"
TOPIC="${TOPIC:-why small AI models matter}"
API_BASE="http://localhost:3000"
API="$API_BASE/api/v1"

# The steps, in the order they run. The slow ones are left out by --quick.
STEPS=(code services image video-scene video-face video-long video-spec agent-ask agent-video mcp-http batch)
SLOW_STEPS=(video-face video-spec batch)

describe_step() {
  case "$1" in
    code) echo "lint, build, the tests with a throwaway Postgres, the script and MCP checks, npm audit" ;;
    services) echo "the containers see their folders, the app is ready, the persona has a voice" ;;
    image) echo "one image from a prompt, through run-batch.sh" ;;
    video-scene) echo "a short video from a topic where the persona only narrates (FACE=off)" ;;
    video-face) echo "a short video from a topic with the persona in the image" ;;
    video-long) echo "a video of 60 seconds with four scenes, written by the local model" ;;
    video-spec) echo "the video of the README, from scripts/specs/example-project-intro-en.json" ;;
    agent-ask) echo "the agent answers a question with its tools, and generates nothing" ;;
    agent-video) echo "the agent makes a video from a goal in plain words" ;;
    mcp-http) echo "the MCP server over HTTP: refused without its key, lists and calls a tool with it" ;;
    batch) echo "two videos from a file of topics, through batch-videos.sh" ;;
    *) return 1 ;;
  esac
}

# ---------------------------------------------------------------- helpers

# seconds_of FILE prints the length of a sound or a video, or nothing.
seconds_of() {
  ffprobe -v error -show_entries format=duration -of csv=p=0 "$1" 2>/dev/null || true
}

# verify_video MP4 checks a finished video against its own narration, which
# is the .wav in the "voice" folder of the same run. It prints one line of
# detail and fails when the file is missing, has no picture, or ends before
# the narration does.
verify_video() {
  local mp4="$1" video voice wav
  [ -f "$mp4" ] || { echo "no video file at ${mp4:-<no path in the output>}"; return 1; }
  video="$(seconds_of "$mp4")"
  [ -n "$video" ] || { echo "the video cannot be read: $mp4"; return 1; }
  # .../<run>/subtitle/sub_x.mp4 → .../<run>/voice/*.wav
  wav="$(ls "${mp4%/*/*}"/voice/*.wav 2>/dev/null | head -n 1 || true)"
  if [ -z "$wav" ]; then
    printf 'video %.1f s (no narration file next to it to compare)\n' "$video"
    return 0
  fi
  voice="$(seconds_of "$wav")"
  if awk -v v="$video" -v a="$voice" 'BEGIN { exit !(v + 0.5 < a) }'; then
    printf 'the narration is cut: video %.1f s, narration %.1f s\n' "$video" "$voice"
    return 1
  fi
  printf 'video %.1f s, narration %.1f s\n' "$video" "$voice"
}

# video_path_in LOG prints the last finished video a generation script named.
video_path_in() {
  grep -oE '/[^[:space:]]+/(subtitle|composite)/(sub|cmp)_[0-9a-f]+\.mp4' "$1" | tail -n 1 || true
}

# The steps that generate need the app and the models. When the services step
# found them missing, they are skipped instead of failing one by one.
SERVICES_OK=unknown
needs_services() {
  if [ "$SERVICES_OK" = "no" ]; then
    echo "skipped: the services step failed"
    return 77
  fi
}

# ------------------------------------------------------------------ steps
# A step prints its detail on its last line. It returns 0 when it passed, 77
# when it was skipped, and anything else when it failed. Everything it prints
# goes to its log.

step_code() {
  local major minor
  major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  minor="$(node -p 'process.versions.node.split(".")[1]' 2>/dev/null || echo 0)"
  if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 13 ]; }; then
    echo "skipped: Node.js 22.13 or later is needed, this terminal has $(node --version 2>/dev/null || echo none). Run: nvm use"
    return 77
  fi
  cd "$ROOT" || return 1
  npm run lint || { echo "lint failed"; return 1; }
  npm run build || { echo "the build failed"; return 1; }

  # The tests that need Postgres get a server of their own, on another port,
  # which is removed when they end. Without Docker they are skipped by Vitest.
  local tests="npm test: in memory only, Docker is not available"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker rm -f smf-e2e-pg >/dev/null 2>&1 || true
    docker run -d --rm --name smf-e2e-pg -e POSTGRES_USER=smf -e POSTGRES_PASSWORD=test \
      -e POSTGRES_DB=smf_test -p 127.0.0.1:5545:5432 postgres:16-alpine >/dev/null || return 1
    local i
    for i in $(seq 1 30); do
      docker exec smf-e2e-pg pg_isready -U smf -d smf_test >/dev/null 2>&1 && break
      sleep 1
    done
    sleep 1
    CI=true TEST_DATABASE_URL=postgres://smf:test@127.0.0.1:5545/smf_test npm run test:coverage
    local status=$?
    docker rm -f smf-e2e-pg >/dev/null 2>&1 || true
    [ "$status" -eq 0 ] || { echo "the tests failed"; return 1; }
    tests="tests with Postgres and coverage"
  else
    npm test || { echo "the tests failed"; return 1; }
  fi
  npm run check:scripts || { echo "check:scripts failed"; return 1; }
  npm run check:mcp || { echo "check:mcp failed"; return 1; }
  npm audit || { echo "npm audit found vulnerabilities"; return 1; }
  echo "lint, build, $tests, script and MCP checks, audit clean"
}

step_services() {
  "$SCRIPTS/check-containers.sh" || { echo "a container does not see its folders: ./scripts/check-containers.sh"; return 1; }
  local ready
  ready="$(curl -s --max-time 10 "$API_BASE/readyz" || true)"
  [ -n "$ready" ] || { echo "the app is not answering at $API_BASE. Start it with: npm run dev:all"; return 1; }
  echo "$ready" | jq . || true
  local unhealthy
  unhealthy="$(echo "$ready" | jq -r '[.checks | to_entries[] | select(.value.healthy == false) | .key] | join(", ")' 2>/dev/null || echo "?")"
  [ -z "$unhealthy" ] || { echo "not ready: $unhealthy"; return 1; }

  local id voice
  id="$(curl -s -H "$T" "$API/personas" | jq -r --arg h "$PERSONA" '.items[] | select(.handle == $h) | .id' | head -n 1)"
  [ -n "$id" ] || { echo "the persona '$PERSONA' does not exist. Create it with ./scripts/create-persona.sh, or set PERSONA"; return 1; }
  voice="$(curl -s -o /dev/null -w '%{http_code}' -H "$T" "$API/personas/$id/voice-profile")"
  [ "$voice" = "200" ] || { echo "the persona '$PERSONA' has no voice. Add it with ./scripts/create-persona.sh"; return 1; }
  echo "containers ok, app ready ($(echo "$ready" | jq -r '.checks.persistence.detail // "?"')), persona '$PERSONA' has a voice"
}

step_image() {
  needs_services || return $?
  local prompts="$E2E_DIR/image-prompt.txt" log="$E2E_DIR/image.out" run status i file root
  printf '%s\n' "a red fox standing in fresh snow, soft overcast light --neg people, text, watermark" >"$prompts"
  "$SCRIPTS/run-batch.sh" "$prompts" 1 scenery 1:1 2>&1 | tee "$log"
  run="$(grep -oE 'r_[0-9a-f]{32}' "$log" | head -n 1 || true)"
  [ -n "$run" ] || { echo "run-batch.sh started no run"; return 1; }
  # The image is made in the background: wait for it, 15 minutes at most.
  for i in $(seq 1 90); do
    status="$(curl -s -H "$T" "$API/render-jobs/$run" | jq -r '[.stages[] | select(.stage == "image") | .status][0] // "unknown"')"
    case "$status" in
      succeeded) break ;;
      failed | dead_letter | cancelled) echo "the image job ended as $status"; return 1 ;;
    esac
    sleep 10
  done
  [ "$status" = "succeeded" ] || { echo "the image was not ready after 15 minutes (status: $status)"; return 1; }
  root="$(storage_root)"
  file="$(ls "$root"/tenants/*/personas/*/"$run"/image/*.png 2>/dev/null | head -n 1 || true)"
  [ -n "$file" ] || { echo "the job succeeded and no image file is in $root"; return 1; }
  echo "image saved: $file"
}

# video_step LOGNAME COMMAND... runs a generation script and checks its video.
video_step() {
  local log="$E2E_DIR/$1.out"
  shift
  "$@" 2>&1 | tee "$log"
  [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "the script ended with an error"; return 1; }
  verify_video "$(video_path_in "$log")"
}

step_video_scene() {
  needs_services || return $?
  FACE=off video_step video-scene timeout 1800 "$SCRIPTS/generate-video.sh" "$TOPIC" "$PERSONA"
}

step_video_face() {
  needs_services || return $?
  video_step video-face timeout 1800 "$SCRIPTS/generate-video.sh" "$TOPIC" "$PERSONA"
}

step_video_long() {
  needs_services || return $?
  FACE=off video_step video-long timeout 3000 "$SCRIPTS/generate-longform.sh" "$TOPIC" "$PERSONA" 60 4
}

step_video_spec() {
  needs_services || return $?
  local spec="$SCRIPTS/specs/example-project-intro-en.json" handle
  handle="$(jq -r .personaHandle "$spec")"
  if ! curl -s -H "$T" "$API/personas" | jq -e --arg h "$handle" '.items[] | select(.handle == $h)' >/dev/null; then
    echo "skipped: the example is narrated by the persona '$handle', which does not exist here"
    return 77
  fi
  video_step video-spec timeout 2400 "$SCRIPTS/run-from-spec.sh" "$spec"
}

step_agent_ask() {
  needs_services || return $?
  local log="$E2E_DIR/agent-ask.out"
  MAX_STEPS=6 timeout 600 "$SCRIPTS/agent.sh" "Which personas exist, and can $PERSONA narrate a video?" 2>&1 | tee "$log"
  [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "the agent did not finish. It needs a model that can call tools: docs/setup/agent.md"; return 1; }
  grep -q 'get_persona\|list_personas' "$log" || { echo "the agent answered without calling a tool"; return 1; }
  echo "$(grep -oE 'model calls=[0-9]+.*' "$log" | tail -n 1)"
}

step_agent_video() {
  needs_services || return $?
  local log="$E2E_DIR/agent-video.out" relative root
  timeout 2400 "$SCRIPTS/agent.sh" "Make a 30-second video about $TOPIC, narrated by $PERSONA, with three scenes. $PERSONA only narrates: no person in the images." 2>&1 | tee "$log"
  [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "the agent did not finish"; return 1; }
  # The agent reports the path of the file inside the storage folder.
  relative="$(grep -oE 'tenants/[^[:space:]`*]+/subtitle/sub_[0-9a-f]+\.mp4' "$log" | tail -n 1 || true)"
  [ -n "$relative" ] || relative="$(grep -oE 'tenants/[^[:space:]`*]+/composite/cmp_[0-9a-f]+\.mp4' "$log" | tail -n 1 || true)"
  [ -n "$relative" ] || { echo "the agent finished and named no video file"; return 1; }
  root="$(storage_root)"
  verify_video "$root/$relative"
}

step_mcp_http() {
  needs_services || return $?
  local port=3399 url key pid i code tools personas
  url="http://127.0.0.1:$port/mcp"
  key="$(read_env_value MCP_HTTP_KEY)" || { echo "MCP_HTTP_KEY is not in .env. Create it with ./scripts/setup-api-keys.sh"; return 1; }
  SMF_MCP_PORT="$port" "$SCRIPTS/mcp-server.sh" --http >"$E2E_DIR/mcp-server.out" 2>&1 &
  pid=$!
  for i in $(seq 1 30); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 -X POST "$url" || true)"
    [ "$code" = "401" ] && break
    sleep 1
  done
  rpc() {
    curl -s --max-time 30 -X POST "$url" -H "Authorization: Bearer $key" \
      -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d "$1" \
      | sed -n 's/^data: //p'
  }
  local result=0 detail=""
  if [ "$code" != "401" ]; then
    detail="the server did not start, or answered $code without a key: see mcp-server.out"
    result=1
  else
    tools="$(rpc '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | jq -r '.result.tools | length' 2>/dev/null || echo 0)"
    personas="$(rpc '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_personas","arguments":{}}}' | jq -r '.result.content[0].text' 2>/dev/null || true)"
    if [ "${tools:-0}" -lt 1 ]; then
      detail="the server listed no tools"
      result=1
    elif ! echo "$personas" | jq -e --arg h "$PERSONA" '.personas[] | select(.handle == $h)' >/dev/null 2>&1; then
      detail="list_personas did not return the persona '$PERSONA'"
      result=1
    else
      detail="401 without the key, $tools tools with it, list_personas returned '$PERSONA'"
    fi
  fi
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  echo "$detail"
  return "$result"
}

step_batch() {
  needs_services || return $?
  local themes="$E2E_DIR/themes.txt" log="$E2E_DIR/batch.out"
  printf '%s\n' "$TOPIC" "three habits that make a morning easier" >"$themes"
  FACE=off timeout 4800 "$SCRIPTS/batch-videos.sh" "$themes" "$PERSONA" 2>&1 | tee "$log"
  [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "batch-videos.sh ended with an error"; return 1; }
  grep -q '2/2 videos OK' "$log" || { echo "not every video of the batch was made"; return 1; }
  verify_video "$(video_path_in "$log")"
}

# ----------------------------------------------------------------- runner

RESULTS=()   # one line for each step: STATUS<TAB>SECONDS<TAB>NAME<TAB>DETAIL
FAILED=0

# run_step NAME runs one step, with its output in E2E_DIR/NAME.log.
run_step() {
  local name="$1" fn="step_${1//-/_}" log="$E2E_DIR/$1.log" started status detail word
  started="$(date +%s)"
  printf '%s  %-12s running, log: %s\n' "$(date +%H:%M:%S)" "$name" "$log"
  "$fn" >"$log" 2>&1
  status=$?
  detail="$(tail -n 1 "$log" 2>/dev/null | cut -c1-200)"
  case "$status" in
    0) word=PASS ;;
    77) word=SKIP ;;
    *)
      word=FAIL
      FAILED=$((FAILED + 1))
      ;;
  esac
  [ "$name" = "services" ] && { [ "$status" -eq 0 ] && SERVICES_OK=yes || SERVICES_OK=no; }
  RESULTS+=("$(printf '%s\t%s\t%s\t%s' "$word" "$(($(date +%s) - started))" "$name" "$detail")")
  printf '%s  %-12s %s  %s\n' "$(date +%H:%M:%S)" "$name" "$word" "$detail"
}

print_summary() {
  local line word seconds name detail
  echo ""
  echo "Summary"
  for line in "${RESULTS[@]}"; do
    IFS=$'\t' read -r word seconds name detail <<<"$line"
    printf '  %-4s  %-12s %4d min %02d s  %s\n' "$word" "$name" "$((seconds / 60))" "$((seconds % 60))" "$detail"
  done
  echo ""
  if [ "$FAILED" -gt 0 ]; then
    echo "$FAILED step(s) failed. The log of each one is in $E2E_DIR"
  else
    echo "Every step that ran passed. The logs are in $E2E_DIR"
  fi
}

main() {
  local selected=() quick="" name
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --list)
        for name in "${STEPS[@]}"; do printf '%-12s %s\n' "$name" "$(describe_step "$name")"; done
        return 0
        ;;
      --quick) quick=yes ;;
      -h | --help)
        sed -n '2,/^set -uo/p' "${BASH_SOURCE[0]}" | sed -e '$d' -e 's/^# \{0,1\}//'
        return 0
        ;;
      -*)
        echo "unknown option: $1. See ./scripts/e2e.sh --help" >&2
        return 2
        ;;
      *)
        describe_step "$1" >/dev/null || {
          echo "unknown step: $1. The steps are: ${STEPS[*]}" >&2
          return 2
        }
        selected+=("$1")
        ;;
    esac
    shift
  done
  if [ "${#selected[@]}" -eq 0 ]; then
    for name in "${STEPS[@]}"; do
      if [ -n "$quick" ] && printf '%s\n' "${SLOW_STEPS[@]}" | grep -qx "$name"; then continue; fi
      selected+=("$name")
    done
  fi

  if [ -n "${DRY_RUN:-}" ]; then
    echo "Would run, with the persona '$PERSONA' and the topic \"$TOPIC\":"
    for name in "${selected[@]}"; do printf '  %-12s %s\n' "$name" "$(describe_step "$name")"; done
    return 0
  fi

  for name in curl jq ffprobe; do
    command -v "$name" >/dev/null 2>&1 || { echo "$name is needed and is not installed" >&2; return 2; }
  done
  # shellcheck source=lib/api-auth.sh
  source "$SCRIPTS/lib/api-auth.sh"
  # shellcheck source=lib/storage-root.sh
  source "$SCRIPTS/lib/storage-root.sh"
  require_api_key

  E2E_DIR="${E2E_DIR:-$ROOT/tmp/e2e/$(date +%Y%m%d-%H%M%S)}"
  mkdir -p "$E2E_DIR" || return 2
  echo "Running ${#selected[@]} step(s) with the persona '$PERSONA'. Logs: $E2E_DIR"
  echo ""
  for name in "${selected[@]}"; do run_step "$name"; done
  print_summary | tee "$E2E_DIR/summary.txt"
  [ "$FAILED" -eq 0 ]
}

# Sourced by its tests, which call the functions one by one.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
