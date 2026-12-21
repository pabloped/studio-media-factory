# Development log

Exhaustive log of every implementation step. Newest entries at the top.
Use this to pick up work mid-stream — each entry says **what** changed and
**why** so the next contributor (human or agent) can resume safely.

Format: `[YYYY-MM-DD] [PhaseN] action — file(s) — rationale`.
Dates use the project's working day (UTC).

---

## Phase 2 → Phase 10 — MVP build (continuous push)

### Feat: Local LLM provider (Ollama) replaces mock for idea/script generation

- [2026-05-06] [Phase 4] **Why**: the mock LLM at
  [`packages/providers/src/mocks/mock-llm.ts`](../packages/providers/src/mocks/mock-llm.ts)
  returns canned `[mock-llm] ${prompt slice}` text. With XTTS now wired
  in, the voice worker was reading that gibberish aloud — the mp4 ran
  the intro coherently then degraded into placeholder fragments. The
  fix is to put a real LLM behind the same vendor abstraction so the
  script worker emits coherent prose for XTTS to speak.
- [2026-05-06] [Phase 4] **Adapter**: new
  [`packages/providers/src/local/ollama-llm.ts`](../packages/providers/src/local/ollama-llm.ts)
  — `LocalOllamaProvider` implementing the `LLMProvider` port
  (`generateText`, `generateStructured<T>`, `classify`, `healthCheck`).
  Talks to `POST /api/generate` with `stream:false`; structured calls
  add `format:'json'` and validate against the caller's Zod schema.
  404 from Ollama → `ValidationError("model not found, pull it first")`;
  network/5xx → `TransientError` so the bus retries. Default timeout
  120 s (bump via env for 7 B models on CPU).
- [2026-05-06] [Phase 4] **Docker stack**: new `infra/ollama/`
  (compose + start/stop/logs/list/pull/test scripts + README).
  Official `ollama/ollama:latest` image, port `127.0.0.1:11434` only,
  `./data:/root/.ollama` for the model cache. `start.sh` is idempotent
  and pulls the default model on first run (~2 min for `llama3.2:3b`,
  ~2 GB).
- [2026-05-06] [Phase 4] **CPU-first by default**: GPU passthrough is
  commented out in the compose file. On 8 GB VRAM cards (the dev
  machine) ComfyUI's SDXL+InstantID stack already saturates VRAM, so
  Ollama runs on CPU (~15 s/script for 3 B models). Same pattern
  XTTS uses. Documented how to flip on GPU when VRAM headroom (12 GB+)
  is available.
- [2026-05-06] [Phase 4] **New env vars** in
  [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts)
  and [`.env.example`](../.env.example):
  `LOCAL_LLM_PROVIDER_ENABLED` (default false),
  `OLLAMA_BASE_URL` (e.g. `http://localhost:11434`),
  `OLLAMA_MODEL` (default `llama3.2:3b`),
  `OLLAMA_TIMEOUT_MS` (default 120000).
- [2026-05-06] [Phase 4] **Routing** in
  [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts):
  Ollama registers when `LOCAL_LLM_PROVIDER_ENABLED && OLLAMA_BASE_URL`,
  and the `llm` capability fallback chain becomes
  `[local-ollama, mock]`. To make Ollama **primary** (not just a
  fallback) set `LLM_DEFAULT_VENDOR=local-ollama` — otherwise the
  default vendor still wins and mock keeps serving.
- [2026-05-06] [Phase 4] **Operator path**:
  ```bash
  cd infra/ollama && ./scripts/start.sh        # pulls llama3.2:3b
  # in .env:
  LOCAL_LLM_PROVIDER_ENABLED=true
  OLLAMA_BASE_URL=http://localhost:11434
  OLLAMA_MODEL=llama3.2:3b
  LLM_DEFAULT_VENDOR=local-ollama
  # restart suite, run a render-job — audio now reads coherent script.
  ```
- [2026-05-06] [Phase 4] **Path to scale**: the adapter contract is
  small (3 methods). Cloud LLMs (Groq for cheap-fast Llama, OpenAI
  gpt-4o-mini for best $/quality, Anthropic Claude for instruction
  fidelity) drop in as new files under
  `packages/providers/src/<vendor>/<vendor>-llm.ts`, registered the
  same way in `bootstrap.ts`, switched via `LLM_DEFAULT_VENDOR`. No
  business-logic changes.
- [2026-05-06] [Phase 4] **Docs**: new
  [`docs/setup/local-llm-ollama.md`](../docs/setup/local-llm-ollama.md)
  (quickstart, model size table, CPU vs GPU, troubleshooting, scale
  table). Cross-linked from
  [`docs/README.md`](../docs/README.md),
  [`docs/setup/README.md`](../docs/setup/README.md), root
  [`README.md`](../README.md) (capabilities table no longer lists LLM
  among the still-mocked capabilities), and
  [`docs/configuration/environment-variables.md`](../docs/configuration/environment-variables.md)
  (new "Local: Ollama" subsection).
- [2026-05-06] [Phase 4] **Verify**: `npm run typecheck` clean,
  `npx vitest run` 8/8 pass, `npm run lint` clean.

### Fix: XTTS cloneVoice writes WAV to filesystem (no upload endpoint)

- [2026-05-05] [Phase 5] **Symptom**:
  `voice-profile-from-path` returned 400 with `XTTS upload_speaker
  failed (404): {"detail":"Not Found"}`.
- [2026-05-05] [Phase 5] **Cause**: the daswer123/xtts-api-server
  wrapper has **no `/upload_speaker` endpoint** (verified via
  `/openapi.json`). My adapter assumed it from the agent's research,
  which was wrong. The wrapper expects voice WAVs to be **dropped
  directly into the speakers folder** — XTTS scans the dir and serves
  whatever filenames it finds at `/speakers`.
- [2026-05-05] [Phase 5] **Fix**: rewrote
  `LocalXTTSVoiceProvider.cloneVoice` in
  [`packages/providers/src/local/xtts-voice.ts`](../packages/providers/src/local/xtts-voice.ts)
  to `writeFile()` the validated WAV directly to a configured speakers
  directory, instead of POSTing multipart to a non-existent endpoint.
  The `vendorVoiceId` returned (the WAV filename without `.wav`) still
  matches what XTTS lists at `/speakers`, so the rest of the flow
  works unchanged.
- [2026-05-05] [Phase 5] **New env var**: `XTTS_SPEAKERS_DIR` — the
  host-side path of the bind-mounted speakers folder (e.g.
  `infra/xtts/speakers`). Container side is `/home/xtts/speakers` via
  the bind mount in `infra/xtts/docker-compose.yml`. Required when
  `LOCAL_VOICE_PROVIDER_ENABLED=true`.
- [2026-05-05] [Phase 5] **For multi-host deployments**: if the suite
  and XTTS run on different machines, point `XTTS_SPEAKERS_DIR` at a
  shared volume (NFS, S3-sync target, etc.). The WAV must end up in
  the directory XTTS reads from.

### Fix: in-memory bus retry didn't trigger tick() — jobs stuck forever

- [2026-05-06] [Phase 1] **Symptom**: composite stage stuck in
  `running` indefinitely. Log showed `composite: no image/video asset
  yet... will retry` followed by `job retrying { delay: 23547 }` — but
  the retry never ran. Even after image and audio finished, the
  composite job sat in the queue with no further executions logged.
- [2026-05-06] [Phase 1] **Root cause**: in
  [`packages/queue/src/in-memory-bus.ts`](../packages/queue/src/in-memory-bus.ts)
  the retry path used
  `setTimeout(() => this.queues.get(queue)?.push(job), delay)` — this
  pushes to the underlying array but does NOT call `tick()`. The
  scheduler only triggers processing in two places:
  - `this.push(queue, job)` (initial enqueue)
  - the `finally` block of a finished job
  When a retry fires on an idle queue (composite queue had no other
  jobs running), the job lands in the array but nothing kicks the
  consumer loop, so it sits forever.
- [2026-05-06] [Phase 1] **Fix**: changed the retry to use
  `this.push(queue, job)` (which calls `tick()` internally). One-line
  change with multi-line comment documenting the trap so this doesn't
  get reverted.

### Fix: XTTS runs on CPU by default (8 GB GPU coexistence)

- [2026-05-06] [Phase 5/Infra] **Symptom**: with both XTTS and ComfyUI
  on the same RTX 4060 Laptop (8 GB VRAM), image generation slowed
  to ~10× the normal rate (`0/28 [03:41]`) and eventually crashed
  with `CUDA error: unspecified launch failure`. After the crash,
  CUDA stayed in a corrupt state — subsequent generations "succeeded"
  in 1 s but produced gray squares.
- [2026-05-06] [Phase 5/Infra] **Cause**: combined VRAM footprint
  exceeded 8 GB:
    SDXL ckpt 5 GB + Refiner 1.3 GB + InstantID 0.5 GB
    + IPAdapter 0.5 GB + XTTS 3-4 GB ≈ 10-11 GB
  → constant swap to Windows shared memory → 10× slowdown → eventual
  CUDA driver hang.
- [2026-05-06] [Phase 5/Infra] **Fix**: XTTS Docker now defaults to
  CPU (`-d cpu` in the CMD), and the GPU passthrough is commented out
  in `docker-compose.yml`. Trade-off: synthesis goes from ~10 s →
  ~30 s for a 30 s line. Acceptable cost for keeping ComfyUI working
  reliably.
- [2026-05-06] [Phase 5/Infra] **To re-enable CUDA for XTTS** (operators
  on 16 GB+ cards): change `-d cpu` → `-d cuda` in the Dockerfile CMD
  AND uncomment the `deploy` + `environment` blocks in
  `docker-compose.yml`, then `docker compose build && docker compose up
  -d`.
- [2026-05-06] [Phase 5/Infra] [`infra/xtts/Dockerfile`](../infra/xtts/Dockerfile)
  + [`infra/xtts/docker-compose.yml`](../infra/xtts/docker-compose.yml):
  documented the rationale and the re-enable recipe inline.

### Fix: composite worker materializes asset inputs to absolute paths

- [2026-05-06] [Phase 6] **Symptom**: render-job composite stage stuck
  in `running` for minutes; no `ffmpeg` process visible in `ps`; no
  `.mp4` ever produced. Image+voice both `succeeded`.
- [2026-05-06] [Phase 6] **Cause**: composite worker fed
  `asset.storagePath` directly to ffmpeg via the Timeline. But
  `storagePath` is the **storage-key** (relative for local-fs:
  `tenants/.../voice/x.wav`; opaque for S3). ffmpeg needs an absolute
  filesystem path. With the relative path, ffmpeg either failed
  silently in spawn (no error path back) or hung waiting for input
  that never opened.
- [2026-05-06] [Phase 6] **Fix**:
  [`services/worker/src/workers/composite.ts`](../services/worker/src/workers/composite.ts)
  now `materializeToFile()`s each asset (image + audio) before building
  the Timeline: pulls bytes via the storage adapter, writes to
  `os.tmpdir()/aivg-composite/<runId>/<assetId>.<ext>`, picks the right
  extension from the asset's mime type, and feeds ffmpeg the absolute
  path. Decouples the worker from the storage backend (works for
  local-fs, S3, etc.) without leaking storage-specific logic into
  ffmpeg-editing.

### Fix: stage workers no longer mark RenderJob failed on Transient errors

- [2026-05-06] [Phase 5] **Symptom**: render-job composite stage showed
  `status: "failed", attempts: 1` — visible immediately on the first
  attempt, even though `heavyRetry.maxAttempts=6` and the worker
  threw `TransientError`. The bus DID retry under the hood, but the
  RenderJob was already locked into `failed` from the first markFailed
  call.
- [2026-05-06] [Phase 5] **Cause**: the `registerStageWorker` helper
  in [`services/worker/src/workers/_helpers.ts`](../services/worker/src/workers/_helpers.ts)
  called `pipeline.markFailed(renderJobId, ...)` on every catch — no
  distinction between retryable and terminal errors. Transient throws
  intended to trigger retry instead froze the RenderJob's reported
  state.
- [2026-05-06] [Phase 5] **Fix**: only call `markFailed` when the error
  class is NOT retryable (i.e. not `Transient` or `RateLimited`). For
  retryable errors, log a warn but leave the RenderJob in `running`;
  the bus retries, and a successful retry calls `markSucceeded`,
  overwriting state correctly.
- [2026-05-06] [Phase 5] **Edge case noted in code**: if all retries
  exhaust → bus dead-letters but the RenderJob stays in `running`. A
  DLQ listener that calls `markFailed` for terminal Transient
  failures is the right place to address this; not yet implemented.

### Fix: composite worker waits for upstream image (was silent skip)

- [2026-05-06] [Phase 6] **Symptom**: render-job ran image+voice+composite;
  voice succeeded, composite reported `succeeded` immediately, but no
  `.mp4` was created. Image stage was still `running` (SDXL
  takes 90-180 s). Composite ran 1.5 s after enqueue, didn't find an
  image asset, logged `no base asset to composite` and returned
  silently.
- [2026-05-06] [Phase 6] **Causes** (two compounding):
  1. `composite.ts` returned a "successful" status when there was no
     base asset — should have errored so the queue retried.
  2. The composite stage was enqueued with `delayMs: 1500` (suited to
     mock providers that finish in ms). Real SDXL/XTTS providers don't
     fit in that window.
- [2026-05-06] [Phase 6] **Fix**:
  - [`services/worker/src/workers/composite.ts`](../services/worker/src/workers/composite.ts):
    throws `TransientError` when the image OR audio asset isn't ready
    yet. The job bus retries with backoff. This is the in-memory
    equivalent of an event-driven "wait for image.completed → enqueue
    composite" pattern; replace with real event listening when off
    the in-memory bus.
  - [`packages/queue/src/topology.ts`](../packages/queue/src/topology.ts):
    bumped `heavyRetry.maxAttempts` from 3 → 6. Total retry window:
    30 + 60 + 120 + 240 + 480 + 900 ≈ 30 min, which comfortably covers
    SDXL+Hi-res worst case (~ 5 min) plus margin.
  - [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts):
    new env var `COMPOSITE_INITIAL_DELAY_MS` (default 30 000). Operators
    on slower hardware can tune; tests set it to 100 to stay fast.
  - [`services/api/src/http/routes/index.ts`](../services/api/src/http/routes/index.ts):
    render-job route reads the new env instead of hardcoding 1500.
  - [`services/api/src/app.test.ts`](../services/api/src/app.test.ts):
    integration test sets `COMPOSITE_INITIAL_DELAY_MS=100` so the mocks-
    only flow still completes within the existing tick window.

### Fix: materializeAssetBody supports `data:` URLs

- [2026-05-05] [Phase 5] **Symptom**: WAV files generated through the
  voice worker (with the previous fix correctly tagged `audio/wav` and
  `.wav` extension) failed to open in Windows with
  `0xC00D36C4 — MF_E_UNSUPPORTED_BYTESTREAM_TYPE`. Direct curl to XTTS
  → file works fine, so XTTS produces valid WAV; the corruption
  happens between provider response and disk write.
- [2026-05-05] [Phase 5] **Cause**: the local XTTS adapter wraps the
  WAV bytes as a `data:audio/wav;base64,…` URL in `storagePath`. The
  voice worker then calls
  [`materializeAssetBody(storagePath)`](../services/worker/src/workers/_asset-bytes.ts)
  to get bytes for the storage adapter. That helper handled `http://`,
  `https://`, `file://` and the mock fallback (`Buffer.from(string)`),
  but had no branch for `data:`. Result: it fell through to
  `Buffer.from(<entire data URL string>)`, which UTF-8-encoded the
  string `"data:audio/wav;base64,UklGRsa..."` and wrote THAT as the
  file content.
- [2026-05-05] [Phase 5] **Fix**: added a `data:` URL branch to
  `materializeAssetBody`. Splits at the comma, validates `;base64` is
  present, and returns `Buffer.from(payload, 'base64')`. Documented
  in the JSDoc alongside the other supported scheme prefixes.
- [2026-05-05] [Phase 5] **Other affected providers**: the same
  pattern applies to any provider that returns inline data URLs (e.g.
  ElevenLabs returning audio/mpeg; image providers that return
  PNG/JPEG inline). All of them now route through the same fix.

### Fix: voice worker passes voice profile + format through

- [2026-05-05] [Phase 5] **Three bugs in
  [`services/worker/src/workers/voice.ts`](../services/worker/src/workers/voice.ts)**
  surfaced after the first end-to-end synthesis with XTTS:
  1. `voiceId: persona.id` was passed to the provider — but XTTS
     identifies speakers by the `vendorVoiceId` registered via the
     voice-profile-from-path API (e.g. `te`, derived from the persona
     handle). So XTTS got a request for an unknown speaker and the
     audio was generated by whatever voice fallback the wrapper picks
     internally — not the cloned voice.
  2. The asset was always saved as `aud_xxx.mp3` with content-type
     `audio/mpeg`, regardless of what format the provider returned.
     XTTS returns WAV; saving WAV bytes under a `.mp3` extension makes
     OS players (Windows Media Player, etc.) fail to open it.
  3. `source.vendor` was hardcoded to the literal `'voice'` —
     impossible to tell from an asset record which provider actually
     generated it (mock vs local-xtts vs cloud).
- [2026-05-05] [Phase 5] **Fix**: the worker now (a) reads the
  persona's `VoiceProfile` to get `vendorVoiceId` and uses it as the
  speaker key (with `persona.id` as fallback), (b) carries the
  provider-reported `format` (wav/mp3/ogg) through to the storage
  step so the file gets the right extension + MIME type
  (`audio/wav`, `audio/mpeg`, `audio/ogg`), and (c) records the
  resolving adapter's `vendor` in `source.vendor` so audit logs and
  asset listings show the truth.
- [2026-05-05] [Phase 5] **Backwards-compatible default**: when no
  voice profile exists for the persona, the worker still calls
  `synthesize` with `persona.id` as voiceId — the mock provider
  ignores it, real providers tend to fall back to a default voice or
  raise (which then triggers router fallback to mock).

### Fix: voice-profile-from-path now picks the real provider, not mock

- [2026-05-05] [Phase 5] **Symptom**: registering a voice via
  `POST /personas/:id/voice-profile-from-path` returned a profile with
  `vendor: "mock"` and `vendorVoiceId: "mock-voice-<handle>"` even when
  `LOCAL_VOICE_PROVIDER_ENABLED=true` and XTTS was running. XTTS's
  `/speakers` endpoint stayed empty because the mock provider's
  cloneVoice no-op'd instead of actually uploading.
- [2026-05-05] [Phase 5] **Cause**: the route picked the provider via
  `registry.fallbackChain('voice')[0]`, which returns `route.default`
  first. When the operator has `VOICE_DEFAULT_VENDOR=mock`, the chain
  is `['mock', 'local-xtts', 'mock']` → `[0]` is mock.
- [2026-05-05] [Phase 5] **Fix**: voice cloning route now walks the
  fallback chain and picks the **first non-mock provider that
  resolves**. Falls back to mock only if literally nothing else is
  registered. Voice cloning into mock is useless by definition; this
  route should never silently route to it.
- [2026-05-05] [Phase 5] [`services/api/src/http/routes/index.ts`](../services/api/src/http/routes/index.ts):
  the `voice-profile-from-path` handler now contains the explicit
  preference logic with a try/catch around `registry.get` to handle
  candidates that are in the chain but not actually registered (e.g.
  `local-xtts` listed but `LOCAL_VOICE_PROVIDER_ENABLED=false`).

### Fix: XTTS server flags use short-form (not GNU long)

- [2026-05-05] [Phase 5/Infra] **Symptom**: container in restart loop;
  log showed `__main__.py: error: unrecognized arguments: 0.0.0.0
  --tts-folder /home/xtts/tts_models` followed by re-print of the CUDA
  banner from Docker's `restart: unless-stopped` re-launching the
  crashed process.
- [2026-05-05] [Phase 5/Infra] **Cause**: the `xtts-api-server` CLI
  uses short-form flags (`-hs`, `-p`, `-ms`, `-o`, `-sf`, `-mf`), not
  the GNU long forms (`--listen`, `--port`, `--model-source`,
  `--output`, `--speaker-folder`, `--tts-folder`) that I had assumed.
  `--listen` IS a flag in the parser but it's a boolean (no argument);
  the host is set via `-hs HOST`.
- [2026-05-05] [Phase 5/Infra] **Fix**: rewrote the `CMD` in
  [`infra/xtts/Dockerfile`](../infra/xtts/Dockerfile) with correct
  short-form flags. No layer rebuild needed — `CMD` is image metadata,
  not a build step.

### Fix: XTTS PortAudio headers needed for PyAudio dep

- [2026-05-05] [Phase 5/Infra] **Symptom**: `pip install xtts-api-server`
  failed building the PyAudio wheel with `fatal error: portaudio.h: No
  such file or directory`. PyAudio is a transitive dep used by
  xtts-api-server for streaming TTS playback (not needed in our
  server-only mode, but it's in the install dep tree).
- [2026-05-05] [Phase 5/Infra] **Fix**: added `portaudio19-dev`,
  `libportaudio2`, `libasound2-dev` via a new apt-get RUN inserted
  AFTER the heavy pip layers (PyTorch, TTS) so those stay cached on
  rebuild. Cost: one extra image layer, ~5 MB of apt packages.
- [2026-05-05] [Phase 5/Infra] **Why not the first apt-get**: putting
  it there would invalidate Docker's cache for layers 5-7 (PyTorch
  ~13 min, TTS ~2 min), forcing a re-download on the rebuild.
  Inserting between TTS and the xtts-api-server install keeps all
  prior layers cached.

### Fix: XTTS skip DeepSpeed (incompatible with runtime base image)

- [2026-05-05] [Phase 5/Infra] **Symptom**: `pip install deepspeed==0.11.2`
  failed in the Dockerfile build with `FileNotFoundError: '/usr/local/cuda/bin/nvcc'`.
  DeepSpeed's setup.py invokes `nvcc -V` to detect CUDA capabilities,
  but the `runtime` CUDA base image only ships the runtime libraries —
  `nvcc` lives in the `devel` variant (~3 GB larger).
- [2026-05-05] [Phase 5/Infra] **Decision**: removed DeepSpeed from the
  Dockerfile and dropped `--deepspeed` from the server CMD. Rationale:
  on 8 GB VRAM cards (RTX 4060 Laptop, RTX 3060 8GB) the ~1 GB of extra
  VRAM DeepSpeed reserves matters more than its ~2× speedup, especially
  when ComfyUI is also loaded. XTTS without DeepSpeed runs at
  ~0.6× realtime — synthesizing 30 s of audio in ~10-15 s on an RTX 4060.
- [2026-05-05] [Phase 5/Infra] [`infra/xtts/Dockerfile`](../infra/xtts/Dockerfile):
  DeepSpeed install line commented out with a clear "to enable" recipe
  (switch base image to `devel` + uncomment + add CMD flag back).

### Fix: XTTS build-from-source (no public Docker image exists)

- [2026-05-05] [Phase 5/Infra] **Symptom**: `infra/xtts/scripts/start.sh`
  failed with `pull access denied for daswer123/xtts-server, repository
  does not exist`. Initial setup assumed the wrapper had a published
  image — there isn't one (the upstream
  [`daswer123/xtts-api-server`](https://github.com/daswer123/xtts-api-server)
  is a Python package, not a Docker image).
- [2026-05-05] [Phase 5/Infra] **Fix**: added
  [`infra/xtts/Dockerfile`](../infra/xtts/Dockerfile) that builds the
  service from source — CUDA 11.8 base, pinned PyTorch 2.1.1 cu118,
  TTS 0.22.0 (last pre-archive release), DeepSpeed 0.11.2,
  xtts-api-server installed via pip from the upstream git repo.
  Reproducible: `XTTS_API_REF` build arg pins to a specific commit.
- [2026-05-05] [Phase 5/Infra] [`infra/xtts/docker-compose.yml`](../infra/xtts/docker-compose.yml):
  switched from `image:` (pull) to `build:` (build from local
  Dockerfile). Image tagged `aivg/xtts:local`. Bind mounts adjusted to
  match the user-home path inside the new image (`/home/xtts/...`).
- [2026-05-05] [Phase 5/Infra] [`infra/xtts/scripts/start.sh`](../infra/xtts/scripts/start.sh):
  now runs `docker compose build` before `up -d`. First-run timing
  warning bumped to "~10 min for build + 5-10 min for model download".
  Healthcheck wait extended from 10 min to 15 min.

### Fix: Postgres port 5433 + drizzle-kit reads project root .env

- [2026-05-05] [Phase 2] **Symptom**: `npm run db:migrate -w
  @aivg/persistence` returned `password authentication failed for user
  "aivg"`. Root cause: the user already had a native Postgres listening
  on `127.0.0.1:5432`. Our container was in `Created` state (never
  started, port collision), and drizzle-kit was talking to the OTHER
  Postgres which has a different `aivg` user / password.
- [2026-05-05] [Phase 2] **Fix 1 — port collision**:
  [`infra/postgres/docker-compose.yml`](../infra/postgres/docker-compose.yml)
  now binds `127.0.0.1:5433:5432` (host 5433 → container 5432). Lets
  the user run our container alongside any pre-existing Postgres on the
  default port without touching the user's setup.
- [2026-05-05] [Phase 2] **Fix 2 — drizzle-kit ignored `.env`**:
  drizzle-kit doesn't auto-load `.env`, so it was using the hardcoded
  fallback URL in `drizzle.config.ts`. Added a tiny inline `.env`
  loader at the top of
  [`packages/persistence/drizzle.config.ts`](../packages/persistence/drizzle.config.ts)
  (zero deps, ~20 lines, supports KEY=value + quoted values + comments)
  that pulls vars from the project root `.env` into `process.env`
  before drizzle-kit reads them. Suite-side `loadConfig()` is still the
  authoritative validator at runtime — this loader exists only for
  drizzle-kit's needs.
- [2026-05-05] [Phase 2] **Default URL** in `drizzle.config.ts` now
  targets `:5433` to match the container's host-port mapping.
- [2026-05-05] [Phase 2] [`.env.example`](../.env.example) +
  [`infra/postgres/README.md`](../infra/postgres/README.md) +
  [`docs/setup/postgres-persistence.md`](../docs/setup/postgres-persistence.md)
  +  [`README.md`](../README.md): all updated to reference 5433. The setup
  doc gained an explicit troubleshooting entry for the
  `password authentication failed` → "wrong-Postgres" misdirection.

### Postgres persistence (MVP slice) + XTTS-v2 voice provider

- [2026-05-05] [Phase 2/5] **Why**: with the
  identity loop working, the next blockers for "Mara's first real
  video" were (a) state surviving suite restarts and (b) a real voice.
  Both ship as local-first Docker services, swappable to cloud later
  via the same vendor-abstraction pattern used for ComfyUI.

#### Postgres (hybrid persistence)

- [2026-05-05] [Phase 2] [`infra/postgres/`](../infra/postgres/) — Postgres
  16 in Docker:
  - `docker-compose.yml`: bind to `127.0.0.1:5432`, all caps dropped
    except the minimum Postgres needs for its data dir (DAC_READ_SEARCH,
    FOWNER, CHOWN, SETUID, SETGID), `no-new-privileges`, scram-sha-256
    auth, `--data-checksums` enabled.
  - `init/01-extensions.sql`: pg_trgm + uuid-ossp on first DB creation.
  - `scripts/`: start.sh (waits for `pg_isready`), stop.sh, logs.sh,
    psql.sh.
  - `.gitignore` excludes `data/`.
- [2026-05-05] [Phase 2] [`packages/persistence/`](../packages/persistence/)
  - Added Drizzle ORM (`drizzle-orm`, `postgres`, `drizzle-kit`).
  - `src/postgres/schema/index.ts`: 5 tables for the MVP slice —
    `tenants`, `personas`, `visual_identities`, `voice_profiles`,
    `assets`. JSONB for nested objects (descriptors, metadata, source);
    text for IDs (app-generated). Asset subtype fields (width, height,
    durationMs, fps, etc.) live in the `metadata` JSONB column.
  - `src/postgres/connection.ts`: `openConnection`/`closeConnection`
    with cached pool.
  - `src/postgres/repos/index.ts`: `PostgresTenantRepo`,
    `PostgresPersonaRepo`, `PostgresVisualIdentityRepo`,
    `PostgresVoiceProfileRepo`, `PostgresAssetRepo`. Each implements
    the same domain port the in-memory version does.
  - `src/postgres/bundle.ts`: `createPostgresPersistence(db)` returns
    a hybrid bundle — Postgres for the 5 MVP entities, in-memory for
    the other 18 (ported as needed; no big-bang migration required).
  - `drizzle.config.ts` + `src/postgres/migrations/0000_initial.sql`
    (auto-generated). Scripts `db:generate`, `db:migrate`, `db:studio`.
- [2026-05-05] [Phase 2] [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts)
  — `openPersistence()` chooses backend based on `DATABASE_URL`: set
  → Postgres (hybrid), unset → in-memory only (legacy default with
  warning).
- [2026-05-05] [Phase 2] [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts)
  — `DATABASE_URL` is now optional (was `min(1)`).
- [2026-05-05] [Phase 2] [`packages/domain/src/persona/index.ts`](../packages/domain/src/persona/index.ts)
  — `VoiceProfile.settings.language` added (operators set a default
  per-profile language for synthesis).
- [2026-05-05] [Phase 2] **New domain port**: `VoiceProfileRepository`
  in [`packages/domain/src/ports/repositories.ts`](../packages/domain/src/ports/repositories.ts)
  — same shape as `VisualIdentityRepository` (CRUD by id +
  `findByPersona`).
- [2026-05-05] [Phase 2] [`packages/persistence/src/in-memory/bundle.ts`](../packages/persistence/src/in-memory/bundle.ts)
  — added `InMemoryVoiceProfileRepo` + bundle entry `voiceProfiles`.

#### XTTS-v2 (local voice cloning)

- [2026-05-05] [Phase 5] [`infra/xtts/`](../infra/xtts/) — Coqui XTTS-v2
  via [`daswer123/xtts-api-server`](https://github.com/daswer123/xtts-api-server)
  in Docker:
  - `docker-compose.yml`: bind to `127.0.0.1:8020`, NVIDIA runtime,
    `--deepspeed --use-cache`, all caps dropped, healthcheck on
    `/docs`. Volumes for `xtts_models/` (~2 GB), `speakers/`, `output/`.
  - `scripts/`: start.sh (waits up to 10 min for first-run model
    download), stop.sh, logs.sh, upload-voice.sh (multipart upload of
    a WAV sample → registers a voice clone).
  - README documents the **CPML license caveat** — XTTS-v2 weights are
    non-commercial; for prod commercial use swap to Piper or ElevenLabs.
- [2026-05-05] [Phase 5] [`packages/providers/src/local/xtts-voice.ts`](../packages/providers/src/local/xtts-voice.ts)
  — `LocalXTTSVoiceProvider` implementing `VoiceProvider`:
  - `synthesize(text, voiceId, language)` → POSTs `/tts_to_audio/`,
    returns the WAV bytes wrapped in a `data:audio/wav;base64,…` URL
    (the existing `materializeAssetBody` worker helper handles data
    URLs identically to `file://` and `http://`).
  - `cloneVoice({samplePaths, label})` → reads the local WAV, validates
    magic bytes (RIFF…WAVE), POSTs multipart to `/upload_speaker`.
    Sanitizes the persona handle into a safe XTTS speaker key. Single
    sample only (XTTS is zero-shot — no training step).
  - `healthCheck` hits `/docs`. Falls back to mock via the router when
    unreachable.
- [2026-05-05] [Phase 5] [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts)
  — registers `LocalXTTSVoiceProvider` when
  `LOCAL_VOICE_PROVIDER_ENABLED=true && XTTS_BASE_URL` set. Routing
  fallback chain for voice now includes `local-xtts` before `mock`.
- [2026-05-05] [Phase 5] [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts)
  — added `LOCAL_VOICE_PROVIDER_ENABLED`, `XTTS_BASE_URL`,
  `XTTS_DEFAULT_LANGUAGE`, `XTTS_TIMEOUT_MS`.
- [2026-05-05] [Phase 5] **New API endpoints** in
  [`services/api/src/http/routes/index.ts`](../services/api/src/http/routes/index.ts):
  - `GET /personas/:id/voice-profile` — fetch the persona's voice
    profile (mirrors `/visual-identity`).
  - `POST /personas/:id/voice-profile-from-path` — upload a local
    WAV, calls `voiceProvider.cloneVoice`, upserts a `VoiceProfile`.
    Body: `{ path, language?, settings? }`. Mirrors
    `visual-identity-from-paths` for symmetry.
- [2026-05-05] [Phase 5] **Recommended config** for local-first MVP:
  ```bash
  # Persistence (Postgres)
  DATABASE_URL=postgres://aivg:aivg-dev-password@localhost:5432/aivg
  POSTGRES_PASSWORD=aivg-dev-password

  # Voice (XTTS-v2)
  LOCAL_VOICE_PROVIDER_ENABLED=true
  XTTS_BASE_URL=http://localhost:8020
  XTTS_DEFAULT_LANGUAGE=es
  ```
  Boot order: `infra/postgres/scripts/start.sh` → run migrations
  (`npm run db:migrate -w @aivg/persistence`) → `infra/xtts/scripts/start.sh`
  (~10 min first run) → `npm run dev:all`.

### Bug: timeout-and-retry was queueing duplicate workflows on ComfyUI

- [2026-05-05] [Phase 6] **Symptom**: user sent 2 prompts, ComfyUI's
  queue showed "1 running, 5 queued" — appeared as if the suite was
  spamming workflows.
- [2026-05-05] [Phase 6] **Root cause**: `LocalComfyImageProvider`
  default `timeoutMs` was 120_000 (2 min). With InstantID + Refiner +
  Hi-res + FaceDetailer + SAM-on-CPU, end-to-end generation takes
  90-120 s. ComfyUI's queue overhead pushes the polled `/history`
  response past the 120 s mark, triggering `TransientError` in
  `poll()`. The router then retries (QUEUE_DEFAULT_ATTEMPTS=5),
  submitting a NEW `/prompt` POST while the original workflow is
  still running on ComfyUI's queue. Each retry adds another duplicate.
- [2026-05-05] [Phase 6] **Fix**: bumped default timeout 120_000 →
  300_000 (5 min). Comfortable headroom over the longest expected
  generation. Added `COMFYUI_TIMEOUT_MS` env var so operators can
  bump higher (600_000 = 10 min) for slower GPUs or more pass stacking.
- [2026-05-05] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  default `timeoutMs` 120_000 → 300_000; JSDoc rewritten to warn
  about the duplicate-queue trap.
- [2026-05-05] [Phase 6] [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts):
  added `COMFYUI_TIMEOUT_MS` (default 300_000).
- [2026-05-05] [Phase 6] [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts):
  wires `COMFYUI_TIMEOUT_MS` through to the adapter constructor.

### Hi-res Fix (better identity on full-body shots)

- [2026-05-05] [Phase 6] **Why**: with FaceDetailer + InstantID at
  guide_size=512, identity in close-ups was excellent but full-body
  shots still under-transferred — the source face area in pass 1
  (~80x100 px) doesn't have enough information for FaceDetailer's
  upscale to express identity, even at high guide_size. The fix is
  to give pass 1 more pixels in the face area before FaceDetailer
  ever sees it.
- [2026-05-05] [Phase 6] **What**: when
  `COMFYUI_HIRESFIX_ENABLED=true`, the workflow appends an upscale +
  re-sample stage between pass 1 (and refiner if active) and the
  final consumer (FaceDetailer or SaveImage). The re-sample reuses
  the InstantID-modified MODEL+POSITIVE+NEGATIVE so identity persists
  through the high-res pass. Resulting image has scale²× pixel count
  (1.5× scale = 2.25× pixels, 2.0× = 4× pixels) — small faces in
  full-body shots get proportionally more resolution.
- [2026-05-05] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  - New `HiResFixSpec` interface (`scale`, `denoise`, `steps`).
  - 3 new options: `hiresfixEnabled`, `hiresfixScale`, `hiresfixDenoise`.
  - `resolveHiResFix()` returns the spec when enabled. Steps default
    to 60% of base profile (partial denoise needs proportionally fewer
    steps).
  - `clampHiresfixScale()` bounds [1.05, 2.5].
  - `buildWorkflow()` inserts 4 nodes (60-63) when hi-res is active:
    `ImageScaleBy` (60, lanczos), `VAEEncode` (61), `KSampler` (62,
    reuses pass-1 MODEL+POS+NEG with InstantID baked in), `VAEDecode`
    (63). The downstream FaceDetailer's `image` input switches from
    `['6', 0]` → `['63', 0]` automatically; SaveImage rewires
    accordingly.
- [2026-05-05] [Phase 6] [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts):
  added `COMFYUI_HIRESFIX_ENABLED` (default false),
  `COMFYUI_HIRESFIX_SCALE` (default 1.5), `COMFYUI_HIRESFIX_DENOISE`
  (default 0.4).
- [2026-05-05] [Phase 6] [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts):
  wires the 3 new env vars.
- [2026-05-05] [Phase 6] **Latency cost**: +50-80% per generation
  (the re-sample is at higher resolution). On the user's RTX 4060
  Laptop (8 GB), generation goes from ~50 s → ~80-90 s.
- [2026-05-05] [Phase 6] **VRAM**: 1.5× scale fits comfortably on
  8 GB. 2.0× scale may OOM on 8 GB cards with SDXL+InstantID loaded
  — clamp to 1.5 if you see OOMs.
- [2026-05-05] [Phase 6] **Recommended config now** (the full identity
  stack):
  ```bash
  COMFYUI_INSTANTID_WEIGHT=0.8
  COMFYUI_INSTANTID_CN_STRENGTH=0.4
  COMFYUI_INSTANTID_END_AT=0.5
  COMFYUI_FACEDETAILER_ENABLED=true
  COMFYUI_FACEDETAILER_DENOISE=0.5
  COMFYUI_HIRESFIX_ENABLED=true
  COMFYUI_HIRESFIX_SCALE=1.5
  COMFYUI_HIRESFIX_DENOISE=0.4
  ```
  Pipeline: pass 1 (InstantID+SDXL+refiner) → hi-res 1.5× re-sample
  with same InstantID model → FaceDetailer face inpaint with same
  InstantID model → SaveImage.

### SAM OOM fix + identity-on-small-faces fix

- [2026-05-05] [Phase 6] **OOM symptom**: `torch.OutOfMemoryError:
  Allocation on device` inside `segment_anything/.../image_encoder.py`
  during the FaceDetailer SAM mask step. Peak memory hit 6.7 GB on an
  8 GB RTX 4060 Laptop — SAM ViT-H needs ~2.4 GB just for the image
  encoder, on top of SDXL+Refiner+InstantID+ControlNet already loaded.
- [2026-05-05] [Phase 6] **Fix**: switched SAMLoader's `device_mode`
  from `'AUTO'` (= CUDA) → `'CPU'`. SAM now runs on CPU with zero
  VRAM impact. CPU latency is ~500 ms-1.5 s per face, which is small
  vs the KSampler cost (~30-60 s per generation).
- [2026-05-05] [Phase 6] Also switched default SAM model from ViT-H
  (~2.4 GB) → ViT-B (~370 MB). On CPU mode the model still loads into
  RAM (40 GB available in WSL), so size is not critical, but ViT-B is
  faster on CPU and quality is sufficient for face-region masks (small
  target). ViT-H still available — set
  `COMFYUI_FACEDETAILER_SAM_MODEL=sam_vit_h_4b8939.pth` to use it.
- [2026-05-05] [Phase 6] [`infra/comfyui/manifest/models.tsv`](../infra/comfyui/manifest/models.tsv):
  added `sams/sam_vit_b_01ec64.pth` alongside ViT-H. Operators with
  more VRAM headroom (12 GB+ cards) can prefer ViT-H + CUDA mode.

### Identity weak when face is small in frame (full-body shots)

- [2026-05-05] [Phase 6] **Symptom**: with the canonical FaceDetailer
  config, identity transferred well in close-up shots but degraded in
  full-body shots — the persona looked generic at small face sizes.
- [2026-05-05] [Phase 6] **Cause**: `guide_size=384` (the community
  default) means the face crop is upscaled to 384px for the inpaint
  sampling. For small faces in full-body shots (~80×100 px), the
  upscale-then-downscale pipeline loses enough detail that InstantID
  can't transfer identity through it. The face inpainted at 384px and
  composited back into a 100px frame area has limited high-frequency
  detail.
- [2026-05-05] [Phase 6] **Fix**: bumped `guide_size` to 512 in
  [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts).
  Inpainting at 512px gives the model ~50% more pixels to express
  identity features. Latency cost: +5-8 s per generation. Quality:
  visible improvement on small-face identity.
- [2026-05-05] [Phase 6] **The remaining tradeoff** (no code can fix —
  inherent to the technique): when the body composition is "free"
  (low cn_strength + early end_at), the body image's face area is
  small and somewhat generic; FaceDetailer can only refine within the
  detected bbox; if the detected face is very small, even at
  guide_size=512 there's a fidelity ceiling. For maximum identity on
  full-body shots, train a Character LoRA — that bakes identity into
  the model and works at any face size.

### FaceDetailer rework — adopted the canonical community pattern

- [2026-05-04] [Phase 6] **Why a rework**: my prior implementations all
  shared a structural mistake — InstantID was being SKIPPED in pass 1
  and RE-APPLIED in pass 2 (the FaceDetailer pass). This created
  coordinate-system mismatches between the InstantID kps reference and
  the FaceDetailer crop, leading to the persona's face being pasted at
  random positions/scales ("paint cutout" effect). Multiple iterations
  with `InstantIDAttentionPatch`, `image_kps` rewiring, denoise tuning,
  wildcard prompts — none could fix the underlying architectural
  decoupling.
- [2026-05-04] [Phase 6] **The canonical pattern** (from community
  workflows and cubiq's README):
  - `ApplyInstantIDAdvanced` is invoked **once**, BEFORE the body
    KSampler. It returns a modified MODEL + POSITIVE + NEGATIVE.
  - The body KSampler runs with these — generates the body image with
    the persona's identity baked in at low fidelity.
  - `FaceDetailer` reuses **the same** MODEL + POSITIVE + NEGATIVE for
    the face inpaint. No second InstantID call. Identity persists
    because it's already in the model+conditioning.
  - To "release" the body composition from the reference's framing
    (so the prompt drives the body, not the portrait):
    `ip_weight=0.8, cn_strength=0.3-0.5, end_at=0.4-0.5` on InstantID.
  - **SAM** converts the rectangular bbox into a face-shaped mask.
    Without SAM, the inpaint mask is a rectangle and the boundary
    against the body shows visible "paint cutout" edges — every
    canonical workflow uses SAM here.
- [2026-05-04] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  - **Removed** `instantidPatchNodes` and `instantidTwoPassNodes`. They
    were dead-end prior approaches.
  - `buildWorkflow` now keeps `passOneInstantID = instantid` (always
    apply InstantID upstream when configured); the `twoPass` flag only
    triggers the FaceDetailer node addition.
  - `faceDetailerNodes` is now 3 nodes: `SAMLoader` (45),
    `UltralyticsDetectorProvider` (50), `FaceDetailer` (51). It
    references the existing nodes 44 (InstantID outputs) for
    model/positive/negative.
  - All FaceDetailer params reset to canonical Impact-Pack defaults:
    `denoise=0.5, feather=5, bbox_dilation=10, bbox_crop_factor=3.0,
    guide_size=384, sam_detection_hint='center-1'`. Plus
    `noise_mask_feather=20, inpaint_model=false` (the reference workflow
    explicit values).
  - `wildcard` defaults to empty (canonical) — reuses the
    InstantID-modified positive prompt as-is.
  - InstantIDSpec gained `endAt` (configurable end_at for InstantID
    duration) + `clampEndAt` helper.
  - FaceDetailerSpec gained `samModel` (path to SAM weights).
- [2026-05-04] [Phase 6] [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts):
  - Added `COMFYUI_INSTANTID_END_AT` (default 1.0; recommend 0.5 in
    FaceDetailer mode).
  - Added `COMFYUI_FACEDETAILER_SAM_MODEL` (default
    `sam_vit_h_4b8939.pth`).
  - Reset `COMFYUI_FACEDETAILER_DENOISE` default 0.65 → 0.5 (canonical).
- [2026-05-04] [Phase 6] [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts):
  wires the new env vars into the adapter.
- [2026-05-04] [Phase 6] [`infra/comfyui/manifest/models.tsv`](../infra/comfyui/manifest/models.tsv):
  added `sams/sam_vit_h_4b8939.pth` (~2.4 GB, from Facebook AI's official
  CDN).
- [2026-05-04] [Phase 6] **Recommended config** (the canonical recipe):
  ```bash
  COMFYUI_INSTANTID_WEIGHT=0.8
  COMFYUI_INSTANTID_CN_STRENGTH=0.4    # release body framing
  COMFYUI_INSTANTID_END_AT=0.5         # release body in late steps
  COMFYUI_FACEDETAILER_ENABLED=true
  COMFYUI_FACEDETAILER_DENOISE=0.5
  # All other FaceDetailer vars: omit, use defaults
  ```
- [2026-05-04] [Phase 6] **Sources cited** (so the next contributor
  doesn't repeat my iterations):
  - [cubiq/ComfyUI_InstantID README](https://github.com/cubiq/ComfyUI_InstantID)

### FaceDetailer two-pass: kps from pass-1 (face placed where it belongs)

- [2026-05-04] [Phase 6] **Symptom**: With FaceDetailer + InstantID +
  high denoise, the persona's face was being injected (identity
  visible) but pasted at random positions within the crop region —
  "como un recorte tosco de paint" / "pega la cara en cualquier lado".
- [2026-05-04] [Phase 6] **Root cause**: `InstantIDAttentionPatch`
  injects identity via attention but provides **no spatial guidance**.
  At high denoise (needed for identity to dominate over the prompt-
  generated face), the original latent is destroyed → the model loses
  positional info and places Mara's face wherever the attention pulls,
  not where the original face was.
- [2026-05-04] [Phase 6] **Fix**: switched two-pass back to
  `ApplyInstantIDAdvanced` BUT pass `image_kps: pass-1's output`. The
  ControlNet then extracts face landmarks from pass 1's
  prompt-generated face (correct body-relative position) instead of
  from the persona's portrait (wrong coordinate system). The result:
  - identity from `image` (the persona's portrait → embedding)
  - position from `image_kps` (pass 1's body face → kps for ControlNet)
  - body composition from pass 1 unchanged
- [2026-05-04] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  - Replaced `instantidPatchNodes` with `instantidTwoPassNodes` —
    builds the 5 InstantID nodes (incl. ControlNetLoader) and wires
    `image_kps` to a caller-provided image input.
  - `faceDetailerNodes` now passes `imageInput` (pass-1 output) as
    both the `image` for FaceDetailer and `image_kps` for InstantID.
  - FaceDetailer's positive/negative come back from node 44 (the
    InstantID-modified conditioning that includes the kps controlnet
    hint), not from the raw CLIP encoders.
- [2026-05-04] [Phase 6] **Defaults rebalanced** for the new setup:
  - `COMFYUI_FACEDETAILER_DENOISE` 0.85 → 0.65. With kps anchoring
    position, denoise can be moderate. Identity still transfers
    strongly because it rides on the InstantID embedding, independent
    of denoise.
  - `bbox_dilation` 30 → 15. Tighter inpaint area is safe now that
    kps holds position.
- [2026-05-04] [Phase 6] **Single-pass InstantID unchanged**: when
  `COMFYUI_FACEDETAILER_ENABLED=false`, the original `instantidNodes`
  (ControlNet with kps from the portrait reference) still runs. That
  still works in single-pass because the entire image is sampled
  together — kps coordinates align with the output coordinates.

### FaceDetailer identity-strength tuning (denoise + wildcard)

- [2026-05-04] [Phase 6] **Symptom (continued)**: After switching pass-2
  to `InstantIDAttentionPatch`, the inpainted face still looked like
  "a face described by the prompt" rather than the persona's reference.
- [2026-05-04] [Phase 6] **Two compounding causes**:
  1. **Denoise too low**: `COMFYUI_FACEDETAILER_DENOISE` defaulted to
     0.5, which preserves ~50% of the pass-1 face pixels. The InstantID
     attention patch then nudges identity but can't dominate — the
     "prompt face" structure survives.
  2. **Full positive prompt was used for the face inpaint**: the body /
     scene description ("woman in red dress on beach, ...") was being
     fed as the positive prompt during the face-region sampling. The
     model interpreted this as "make a face that matches a woman in red
     dress on a beach" — generic. The InstantID identity bias had to
     fight against that text guidance and lost.
- [2026-05-04] [Phase 6] **Fixes**:
  - Bumped default `COMFYUI_FACEDETAILER_DENOISE` from 0.5 → 0.85.
    Almost full regeneration of the face crop, letting InstantID's
    identity dictate the result.
  - Added `COMFYUI_FACEDETAILER_WILDCARD` env var. When set,
    REPLACES the positive prompt for the face-only inpaint. Default:
    `"highly detailed face, sharp focused eyes, natural realistic skin
    texture, photorealistic"` — face-focused, no scene context, no
    competing prompt guidance. The full positive prompt remains in
    effect for pass 1 (composition / scene).
  - Dropped the `noise` param of `InstantIDAttentionPatch` from 0.35
    to 0.0. The 0.35 default is appropriate for the single-pass full
    Apply node (where the perturbation helps natural blending into the
    rest of the image), but it weakens identity in the FaceDetailer
    crop where we want maximum identity adherence.
- [2026-05-04] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  - `FaceDetailerSpec` now carries `wildcard: string`.
  - `resolveFaceDetailer` defaults wildcard to the face-focused prompt.
  - `instantidPatchNodes` uses `noise: 0.0`.
- [2026-05-04] [Phase 6] [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts):
  bumped `COMFYUI_FACEDETAILER_DENOISE` default to 0.85; added
  `COMFYUI_FACEDETAILER_WILDCARD` (optional string).
- [2026-05-04] [Phase 6] [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts):
  wires the new wildcard env into the adapter (only when defined,
  preserves the spec's default otherwise).
- [2026-05-04] [Phase 6] **Recommended config now**:
  ```bash
  COMFYUI_INSTANTID_WEIGHT=1.0
  COMFYUI_FACEDETAILER_ENABLED=true
  COMFYUI_FACEDETAILER_DENOISE=0.85
  # COMFYUI_FACEDETAILER_WILDCARD=  ← omit, lets default kick in
  ```

### FaceDetailer pass-2 switched to `InstantIDAttentionPatch`

- [2026-05-04] [Phase 6] **Symptom**: With FaceDetailer two-pass on, the
  inpainted face looked like "what the prompt describes a face to be"
  rather than the persona. The custom face was clearly being requested
  but the identity wasn't sticking.
- [2026-05-04] [Phase 6] **Root cause**: I was using
  `ApplyInstantIDAdvanced` for pass-2. That node returns a modified
  MODEL **plus** CONDITIONING that carries the face-landmark ControlNet
  hint. The hint's spatial coordinates correspond to the REFERENCE
  image (e.g. 768×768 of the persona's portrait). When FaceDetailer
  crops a small face region from pass 1 (e.g. 200×300) and re-samples
  it, the ControlNet hint coordinates don't match the crop's coordinate
  system. The controlnet then forces an incoherent spatial signal that
  drowns out the identity adapter, leaving the prompt to dictate the
  inpainted face — exactly the symptom.
- [2026-05-04] [Phase 6] **Fix**: pass-2 now uses
  `InstantIDAttentionPatch` instead. That node only patches the model's
  attention with the InsightFace embedding — no ControlNet, no spatial
  conditioning, no coordinate mismatch. The patched model + the
  original prompt encodings go straight into FaceDetailer.
- [2026-05-04] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  - New `instantidPatchNodes(spec, modelInput)` helper returning 4
    nodes (LoadImage 40, InstantIDFaceAnalysis 41, InstantIDModelLoader
    42, InstantIDAttentionPatch 44). No ControlNetLoader, no
    `ApplyInstantIDAdvanced`.
  - `faceDetailerNodes` now calls `instantidPatchNodes` and feeds
    FaceDetailer the original `positive`/`negative` (not the
    InstantID-modified ones). Long inline comment explains the why so
    the next person doesn't switch back to the full Apply node.
- [2026-05-04] [Phase 6] **Single-pass InstantID unchanged**: the
  original `instantidNodes` (5 nodes incl. ControlNet) is still used
  when `COMFYUI_FACEDETAILER_ENABLED=false`. In single-pass the entire
  image is sampled in one go, so the ControlNet hint coordinates align
  with the output image and the spatial guidance works correctly.
- [2026-05-04] [Phase 6] **Cn_strength is now ignored when FaceDetailer
  is on**, since the patch node doesn't take it. The `WEIGHT` env var
  still controls identity strength via the `weight` param of the patch.

### Reference-image roles (face vs body) + FaceDetailer crop fix

- [2026-05-04] [Phase 6] **Symptom**: With FaceDetailer two-pass enabled,
  the user reported the output was "morphing the portrait reference with
  some characteristics from the prompt" instead of generating a free body
  composition. Log analysis showed two compounding bugs:
  1. `bbox_crop_factor: 3.0` (Impact-Pack default) was multiplying the
     detected face bbox by 3, overflowing the image bounds. The
     "FaceDetailer face region" became the entire 768×1344 frame, so
     InstantID was inpainting the whole image.
  2. IPAdapter in pass 1 was consuming the same set of references as
     InstantID — including the tight portrait — biasing the composition
     toward close-up faces. That gave FaceDetailer a 484×773 detected
     face on a 768×1344 frame (63% of the width), which then × 3 = total
     overflow.
- [2026-05-04] [Phase 6] **Quick fix**: dropped `bbox_crop_factor` to
  1.5 in [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts).
  Even when pass 1 generates an unusually large face, the inpaint stays
  bounded to the face area + a margin, never the whole frame.
- [2026-05-04] [Phase 6] **Real fix**: per-reference role tagging.
  Production InstantID + IPAdapter stacks use **different reference sets
  for each tool** — InstantID needs tight portraits for clean face
  landmarks; IPAdapter needs full-body shots for body/clothing transfer.
  Forcing both to share the same set creates conflicts.
- [2026-05-04] [Phase 6] [`packages/domain/src/persona/index.ts`](../packages/domain/src/persona/index.ts):
  added `ReferenceRole = 'face' | 'body' | 'any'` and `referenceRoles?:
  ReferenceRole[]` (parallel to `referenceAssetIds`) on `VisualIdentity`.
  Default `'any'` means back-compat for pre-roles identities.
- [2026-05-04] [Phase 6] [`packages/providers/src/capabilities/image.ts`](../packages/providers/src/capabilities/image.ts):
  added `referenceRoles?: ReferenceRole[]` to `IdentityRef`, parallel to
  `referenceImages`.
- [2026-05-04] [Phase 6] [`services/worker/src/workers/image.ts`](../services/worker/src/workers/image.ts):
  `resolveIdentityRef` now propagates the per-ref role from the
  `VisualIdentity` row to the adapter.
- [2026-05-04] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  - `resolveInstantID` now picks the first ref with role `'face'`. Falls
    back to the first `'any'` ref if no face ref exists. Skips InstantID
    when only `'body'` refs are available (rather than mis-applying it
    to a small face).
  - `resolveIPAdapter` now uploads only refs with role `'body'` or
    `'any'`. Skips IPAdapter when all refs are face-tagged. This is the
    fix for the original symptom — the portrait no longer biases pass 1.
- [2026-05-04] [Phase 6] [`services/api/src/http/routes/index.ts`](../services/api/src/http/routes/index.ts):
  both visual-identity endpoints accept an optional roles array
  (`referenceRoles` for `POST /personas/:id/visual-identity`, `roles`
  for `POST /personas/:id/visual-identity-from-paths`). Length must
  match the corresponding asset/path array; omitted = all `'any'`.
- [2026-05-04] [Phase 6] **Recommended use** for production results:
  ```bash
  curl -X POST .../visual-identity-from-paths \
    -d '{
      "paths": [
        "/abs/portrait.jpg",
        "/abs/body1.jpg",
        "/abs/body2.jpg",
        "/abs/body3.jpg"
      ],
      "roles": ["face", "body", "body", "body"]
    }'
  ```
  Pass 1 (composition + body): IPAdapter learns body/style/clothing from
  the 3 body shots, prompt drives pose/scene. Pass 2 (face): InstantID
  uses the portrait for face identity, inpaints only the face region.
  Result: free body composition + locked face identity.

### Impact-Pack/Subpack Python deps baked into Dockerfile

- [2026-05-04] [Phase 6/Infra] [`infra/comfyui/Dockerfile`](../infra/comfyui/Dockerfile):
  added `RUN pip install --user piexif dill segment-anything transformers
  ultralytics`. Without these, Impact-Pack and Impact-Subpack import-fail
  at ComfyUI startup with:
  - `ModuleNotFoundError: No module named 'piexif'` (Impact-Pack)
  - `ModuleNotFoundError: No module named 'ultralytics'` (Impact-Subpack)
  Symptom in the user-facing error: `Node 'UltralyticsDetectorProvider'
  not found. The custom node may not be installed.` Same trap as InstantID
  → InsightFace.
- [2026-05-04] [Phase 6/Infra] **Skipped on purpose**: `sam2` from
  `facebookresearch/sam2` (Impact-Pack's git+pip dep). It's heavy (CUDA
  build), only used by SAM-mask variants of Detailer, and our
  `FaceDetailer` config is bbox-only. If a future workflow needs SAM
  masks, add `git+https://github.com/facebookresearch/sam2` here.
- [2026-05-04] [Phase 6/Infra] Rebuild required to pick up the new
  layer: `cd infra/comfyui && docker compose build && docker compose up -d`.

### FaceDetailer two-pass (free body composition + locked face identity)

- [2026-05-04] [Phase 6] **Why**: InstantID alone forces output framing to
  match the reference's face proportion via the landmark ControlNet. Tight
  portrait ref → output is always head-shot; full-body ref → cara chica
  pero identity weakens. Lowering `cn_strength` frees framing but degrades
  identity (the CN contributes face geometry, not just position). This is
  the production-standard fix used by every serious SDXL identity workflow.
- [2026-05-04] [Phase 6] **What**: When
  `COMFYUI_FACEDETAILER_ENABLED=true` AND InstantID is configured AND
  identity is passed, `LocalComfyImageProvider` switches to a two-pass
  workflow:
  - Pass 1: base SDXL (+ optional refiner + LoRA + IPAdapter for body)
    generates the full image driven by the prompt only — no InstantID.
    Composition and framing are free.
  - Pass 2: FaceDetailer detects the face bbox via YOLO, masks it,
    and inpaints the region using InstantID at full configured strength.
    Identity is locked, but only inside the face mask — the body/scene
    from pass 1 are untouched.
- [2026-05-04] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  - `FaceDetailerSpec` interface (bboxModel + denoise).
  - 3 new options: `facedetailerEnabled`, `facedetailerBboxModel`,
    `facedetailerDenoise`.
  - `resolveFaceDetailer()` returns the spec when enabled + InstantID
    resolved; logs a warning when enabled without InstantID.
  - `faceDetailerNodes()` returns the pass-2 graph fragment (3 logical
    blocks: detector loader at id 50, InstantID block at 40-44 re-built
    for the inpaint stage, FaceDetailer at id 51).
  - `buildWorkflow()` restructured: when two-pass is active, pass 1 omits
    InstantID; after building the base/refiner workflow, the FD nodes are
    appended and `SaveImage` (node 7) is rewritten to consume `['51', 0]`
    instead of `['6', 0]`.
  - `clampDenoise()` helper bounds the denoise to [0.05, 1.0].
- [2026-05-04] [Phase 6] **IPAdapter mutex relaxed in two-pass mode**:
  previously InstantID and IPAdapter were mutually exclusive (they both
  modify the KSampler model input). With two-pass, IPAdapter runs in
  pass 1 (body/style) and InstantID runs in pass 2 (face only), so they
  no longer collide. The mutex is preserved when FaceDetailer is off.
- [2026-05-04] [Phase 6] [`packages/core/src/config/schema.ts`](../packages/core/src/config/schema.ts):
  added `COMFYUI_FACEDETAILER_ENABLED` (boolean, default false),
  `COMFYUI_FACEDETAILER_BBOX_MODEL` (default `bbox/face_yolov8m.pt`),
  `COMFYUI_FACEDETAILER_DENOISE` (default 0.5).
- [2026-05-04] [Phase 6] [`packages/runtime/src/bootstrap.ts`](../packages/runtime/src/bootstrap.ts):
  wires the 3 env vars into the adapter constructor.
- [2026-05-04] [Phase 6] [`infra/comfyui/manifest/custom-nodes.txt`](../infra/comfyui/manifest/custom-nodes.txt):
  added `ltdrdata/ComfyUI-Impact-Pack` (provides `FaceDetailer`) and
  `ltdrdata/ComfyUI-Impact-Subpack` (provides
  `UltralyticsDetectorProvider` for YOLO bbox detection).
- [2026-05-04] [Phase 6] [`infra/comfyui/manifest/models.tsv`](../infra/comfyui/manifest/models.tsv):
  added `ultralytics/bbox/face_yolov8m.pt` from
  `Bingsu/adetailer` (the canonical HuggingFace mirror used by the Impact
  ecosystem). `.pt` is pickle, allowed via the manifest's vetted-only rule.
- [2026-05-04] [Phase 6] [`.env.example`](../.env.example): documents all 3
  new vars + the two-pass flow + dependencies.
- [2026-05-04] [Phase 6] **Recommended config** for production-grade
  results once everything is in place:
  ```bash
  COMFYUI_INSTANTID_WEIGHT=0.9
  COMFYUI_INSTANTID_CN_STRENGTH=1.0    # cn no longer constrains framing
  COMFYUI_FACEDETAILER_ENABLED=true
  COMFYUI_FACEDETAILER_DENOISE=0.5
  ```
  Latency cost: +30–50% per generation (the inpaint pass is on a
  cropped face region, so it's faster than a full second generation).

### InstantID: switched node to `ApplyInstantIDAdvanced`

- [2026-05-04] [Phase 6] [`packages/providers/src/local/comfyui-image.ts`](../packages/providers/src/local/comfyui-image.ts):
  the `instantidNodes()` builder used `ApplyInstantID` (simple), whose
  `INPUT_TYPES` only exposes a single `weight` input. That meant
  `COMFYUI_INSTANTID_CN_STRENGTH` was parsed by the schema and
  propagated through the `InstantIDSpec`, but **never actually reached
  the workflow** — the simple node falls back to `cn_strength = weight`
  internally. Operators tweaking CN_STRENGTH saw zero effect on framing.
- [2026-05-04] [Phase 6] Switched to `ApplyInstantIDAdvanced` (subclass
  of the simple node in
  `infra/comfyui/custom_nodes/ComfyUI_InstantID/InstantID.py:400`)
  which exposes `ip_weight` (identity) and `cn_strength` (face-landmark
  ControlNet) as separate inputs. Now both env vars do what the
  documentation claims:
  - `COMFYUI_INSTANTID_WEIGHT` → identity adapter strength
  - `COMFYUI_INSTANTID_CN_STRENGTH` → landmark CN strength (controls
    face position/size lock to the reference's framing)
- [2026-05-04] [Phase 6] Also added `noise: 0.35` to match the cubiq
  recipe default (was implicitly 0 before — adapter-injected face was
  too "clean" relative to the rest of the generation, sometimes causing
  a visible boundary).
- [2026-05-04] [Phase 6] `ApplyInstantIDAdvanced` requires `combine_embeds`
  in its `INPUT_TYPES` (the simple node infers it). Added
  `combine_embeds: 'average'` — correct for single-image refs (also
  what we'd want for multi-image, when that's implemented).

### Gotcha: antelopev2 auto-extracts into a nested subdir

- [2026-05-04] [Phase 6/Infra] First InstantID run inside the container
  triggers InsightFace to download `antelopev2.zip` (~280 MB) into
  `infra/comfyui/models/insightface/models/antelopev2/`. The zip extracts
  with an extra nested `antelopev2/` directory inside, leaving the 5
  `.onnx` files at:
  ```
  models/insightface/models/antelopev2/antelopev2/*.onnx   ← wrong
  ```
  but InsightFace looks for them at:
  ```
  models/insightface/models/antelopev2/*.onnx              ← right
  ```
  The mismatch surfaces as `AssertionError: assert 'detection' in self.models`
  in `InstantID.py:217`
  → `face_analysis.py:43`.
- [2026-05-04] [Phase 6/Infra] **Fix** (one-time after first download):
  ```bash
  cd infra/comfyui/models/insightface/models/antelopev2
  mv antelopev2/*.onnx .
  rmdir antelopev2
  ```
  After flattening, the 5 expected files (`1k3d68.onnx`, `2d106det.onnx`,
  `genderage.onnx`, `glintr100.onnx`, `scrfd_10g_bnkps.onnx`) live one
  level up and InsightFace loads them. `scrfd_10g_bnkps.onnx` is the
  `'detection'` model the assert checks for.
- [2026-05-04] [Phase 6/Infra] **Why we don't pre-fix this**: InsightFace
  downloads the zip on first use from inside the container. The host-side
  `sync-models.sh` doesn't see the download. A future improvement would
  be to add `antelopev2.zip` to `manifest/models.tsv` with an "unzip +
  flatten" step, but that requires the script to learn about
  archive-handling — deferred.

### Reproducible ComfyUI bootstrap (custom nodes + models manifests)

- [2026-05-04] [Phase 6/Infra] Goal: rebuild a working ComfyUI from a
  clean repo clone with one or two scripted commands, instead of a chain
  of manual `git clone` + `wget` + `pip install` steps that lived only
  in shell history.
- [2026-05-04] [Phase 6/Infra] [`infra/comfyui/Dockerfile`](../infra/comfyui/Dockerfile):
  added `RUN pip install --user insightface onnxruntime-gpu` so InstantID
  Python deps survive image rebuilds (previously installed via
  `docker compose exec`, lost on `down --rmi`).
- [2026-05-04] [Phase 6/Infra] [`infra/comfyui/manifest/custom-nodes.txt`](../infra/comfyui/manifest/custom-nodes.txt):
  one git URL per line; ships with `cubiq/ComfyUI_IPAdapter_plus` and
  `cubiq/ComfyUI_InstantID`. Supports `URL@<sha>` to pin a commit.
- [2026-05-04] [Phase 6/Infra] [`infra/comfyui/manifest/models.tsv`](../infra/comfyui/manifest/models.tsv):
  TSV `subfolder<TAB>filename<TAB>url`. Hardcoded URLs for SDXL base /
  refiner / turbo, IPAdapter weights, CLIP Vision encoder, InstantID
  adapter (`.bin` allowed for InstantX-official URL only), InstantID
  ControlNet.
- [2026-05-04] [Phase 6/Infra] [`infra/comfyui/scripts/sync-custom-nodes.sh`](../infra/comfyui/scripts/sync-custom-nodes.sh):
  idempotent — clones missing nodes, leaves existing dirs untouched so
  local edits survive. Returns non-zero on partial failure.
- [2026-05-04] [Phase 6/Infra] [`infra/comfyui/scripts/sync-models.sh`](../infra/comfyui/scripts/sync-models.sh):
  idempotent — downloads missing files, skips existing, never
  overwrites. Allows `.bin`/`.pth` only for files explicitly in the
  manifest (the standalone `download-model.sh` still refuses them).
  `--dry-run` flag for previewing.
- [2026-05-04] [Phase 6/Infra] [`infra/comfyui/scripts/start.sh`](../infra/comfyui/scripts/start.sh):
  now calls `sync-custom-nodes.sh` automatically before `up -d`. Models
  remain a separate explicit step (multi-GB downloads shouldn't be
  silent).
- [2026-05-04] [Phase 6/Infra] README rewritten with a
  "reproducible-from-scratch flow" table mapping each concern to where
  it's pinned: image deps → Dockerfile, nodes → manifest, models →
  manifest, hardening → compose, runtime knobs → `.env`. Custom-node
  section now points to the manifest as the canonical path.

### InstantID — state-of-the-art identity transfer

- [2026-05-04] [Phase 6] `LocalComfyImageProvider` now supports InstantID.
  When `COMFYUI_INSTANTID_MODEL` and `COMFYUI_INSTANTID_CONTROLNET` are
  configured AND identity references are passed, the workflow uses
  InstantID instead of IPAdapter. The two are mutually exclusive on a
  per-call basis (caller resolves InstantID first; if it succeeds,
  IPAdapter is skipped for that call).
- [2026-05-04] [Phase 6] New 5-node block injected when InstantID is
  active:
  - `40` LoadImage (the reference)
  - `41` InstantIDFaceAnalysis (loads InsightFace; provider=CUDA)
  - `42` InstantIDModelLoader (loads InstantID adapter weights)
  - `43` ControlNetLoader (loads InstantID ControlNet)
  - `44` ApplyInstantID (combines all; outputs MODEL + CONDITIONING+ + CONDITIONING-)
- [2026-05-04] [Phase 6] KSampler model/positive/negative all come from
  node `44` when InstantID is active (versus only `model` from node `13`
  when IPAdapter is). This is because ApplyInstantID rewires the
  conditioning, not just the model.
- [2026-05-04] [Phase 6] Refiner stage is unchanged regardless of
  InstantID — canonical recipe applies the identity transfer only to the
  base. Same pattern as LoRA and IPAdapter.
- [2026-05-04] [Phase 6] Schema (`packages/core/src/config/schema.ts`):
  added `COMFYUI_INSTANTID_MODEL`, `COMFYUI_INSTANTID_CONTROLNET`
  (both optional), `COMFYUI_INSTANTID_WEIGHT` (default 0.8),
  `COMFYUI_INSTANTID_CN_STRENGTH` (default 0.65).
- [2026-05-04] [Phase 6] Helpers `clampInstantIDWeight()` (0–2) and
  `clampCnStrength()` (0–1) bound the values to safe ranges.
- [2026-05-04] [Phase 6] Multi-image InstantID is non-trivial (each
  image needs its own face analysis pass + chained ApplyInstantID nodes
  with the same model). Single-image only in this iteration; deferred.
- [2026-05-04] [Phase 6] Setup: requires the `cubiq/ComfyUI_InstantID`
  custom node + InsightFace pip lib + ~1.5 GB of models (InstantID
  adapter ~700 MB, InstantID ControlNet ~800 MB, antelopev2
  auto-downloaded ~280 MB). `.env.example` documents the env vars and
  the install dependencies; full step-by-step lives in the setup guide.

### Multi-image IPAdapter — uses all reference images, not just the first

- [2026-05-04] [Phase 6] `IPAdapterSpec.referenceFilename` (single) →
  `referenceFilenames: string[]`. `resolveIPAdapter` now uploads every
  reference image to ComfyUI, not only the first; logs `count` so operators
  can confirm.
- [2026-05-04] [Phase 6] `ipadapterNodes()` now generates one `LoadImage`
  per reference (ids 16, 17, 18, …) and chains `ImageBatch` nodes
  (ids 30, 31, …) to combine them into a single batch fed to
  `IPAdapterAdvanced`. Single-reference case is unchanged (no batch needed).
- [2026-05-04] [Phase 6] `combine_embeds` is now `'average'` when
  `referenceFilenames.length > 1` and `'concat'` when single. Average is
  the canonical setting for multi-image identity transfer (the model
  averages the per-image CLIP embeddings into one identity vector instead
  of trying to satisfy each separately, which would dilute identity).
- [2026-05-04] [Phase 6] Use case unlocked: register 5 references mixing
  close-ups + medium + wide shots → IPAdapter learns face + body
  proportions, prompt controls scene/pose. The previous single-image
  behavior forced the model to copy the framing of the only reference.

### Visual identity from local files (real photos or reused generations)

- [2026-05-04] [Phase 6] New endpoint
  `POST /api/v1/personas/:id/visual-identity-from-paths`. Body
  `{ paths: ["/abs/path1.png", ...], descriptors?: {} }`. For each path:
  reads the file with `fs.readFile`, validates magic bytes
  (PNG / JPEG / WebP only), stores via the configured `StorageProvider`
  under `tenants/<t>/personas/<p>/references/<filename>`, creates an
  `ImageAsset` row with `pipelineRunId='ref_upload'` and
  `metadata.useCase='reference'`, and upserts the persona's
  `VisualIdentity` with the new asset ids. One call replaces the previous
  flow of "generate → list audit → register identity".
- [2026-05-04] [Phase 6] Helper `detectImageMime()` reads magic bytes for
  PNG (89 50 4E 47), JPEG (FF D8 FF), WebP (RIFF…WEBP). Other formats are
  rejected with a 400. Lightweight enough that we don't need an
  image-decoding library.
- [2026-05-04] [Phase 6] Width/height left at 0 — the IPAdapter doesn't
  need them and avoiding image decoding keeps the dependency surface flat.
- [2026-05-04] [Phase 6] Use cases enabled:
  1. **Reuse generated PNGs** across in-memory restarts. Generations live
     in `infra/comfyui/output/` regardless of suite restarts; this endpoint
     re-imports them as Asset rows + identity in seconds.
  2. **Real-model onboarding** with consent. Operator drops shoot photos
     in a folder and points the suite at them.
  Security note: paths are read with the suite's UID, so it's effectively
  "anything the operator can read". For production behind a multi-tenant
  API, this endpoint should be replaced with multipart upload and
  path-allow-list validation.

### `scripts/run-batch.sh` accepts an existing persona handle

- [2026-05-04] [Phase 6] `scripts/run-batch.sh` extended with optional 3rd
  argument: persona handle. Behavior:
  - Without it: creates a fresh ephemeral persona per run (legacy behavior).
  - With it: looks up the existing persona; if not found, creates one with
    that handle. Critical use case: pass the handle of a persona that has a
    `VisualIdentity` registered → every generation in the batch uses
    IPAdapter and produces consistent identity.
- [2026-05-04] [Phase 6] Added a pre-batch detection step that queries
  `GET /personas/:id/visual-identity` and prints whether IPAdapter will be
  active. Reminds operator to bump SLEEP to ~60s when it is, since IPAdapter
  + refiner runs ~45–55s per image.
- [2026-05-04] [Phase 6] Output section now lists both suite-side
  (`/tmp/aivg/storage/...`) and raw ComfyUI-side
  (`infra/comfyui/output/`) PNGs.

### IPAdapter API alignment with current cubiq plus version

- [2026-05-04] [Phase 6] First fix added `weight_type: 'linear'` to the
  `IPAdapter` node inputs (was missing → ComfyUI rejected the workflow with
  `Required input is missing: weight_type`).
- [2026-05-04] [Phase 6] Second fix: `'linear'` belongs to `IPAdapterAdvanced`,
  not the simple `IPAdapter` node. The simple node only accepts `'standard'`,
  `'prompt is more important'`, `'style transfer'`. Switched to `'standard'`.
- [2026-05-04] [Phase 6] Third fix: the simple `IPAdapter` node
  (`IPAdapterSimple` internally) dropped `clip_vision` as a direct input —
  it now expects clip vision bundled inside `ipadapter` from an
  `IPAdapterUnifiedLoader`. Switched to `IPAdapterAdvanced` which keeps
  explicit clip_vision input plus `combine_embeds`, `embeds_scaling`. This
  also lets us use `weight_type: 'linear'` again. Added required fields
  `combine_embeds: 'concat'` and `embeds_scaling: 'V only'`. The latter is
  the recommended setting for portrait identity transfer.

### Image quality — option #11 implemented (IPAdapter / consistent identity)

- [2026-05-04] [Phase 6] Added IPAdapter support to `LocalComfyImageProvider`.
  The previous `generateImageWithIdentity()` was a stub that ignored the
  identity argument; it now uploads the first reference image to ComfyUI's
  `input/` folder via `/upload/image` and inserts four IPAdapter nodes
  (`IPAdapterModelLoader`, `CLIPVisionLoader`, `LoadImage`, `IPAdapter`)
  into the workflow.
- [2026-05-04] [Phase 6] Workflow node IDs reserved:
  `'12'` LoraLoader, `'13'` IPAdapter, `'14'` IPAdapterModelLoader,
  `'15'` CLIPVisionLoader, `'16'` LoadImage. Model-source chain is
  `Checkpoint → (LoRA?) → (IPAdapter?) → KSampler`. With refiner active,
  IPAdapter is applied only to the base stage (canonical recipe — refiner
  doesn't take IPAdapter).
- [2026-05-04] [Phase 6] Schema (`packages/core/src/config/schema.ts`):
  `COMFYUI_IPADAPTER_MODEL`, `COMFYUI_CLIP_VISION_MODEL` (both optional),
  `COMFYUI_IPADAPTER_WEIGHT` (number, default 0.7). When the first two are
  unset, `generateImageWithIdentity` logs a warning and falls back to
  text-only generation.
- [2026-05-04] [Phase 6] Domain (`packages/domain/src/ports/repositories.ts`):
  added `VisualIdentityRepository` port. Persistence
  (`packages/persistence/src/in-memory/bundle.ts`): `InMemoryVisualIdentityRepo`
  + bundle entry `visualIdentities`.
- [2026-05-04] [Phase 6] Capability interface
  (`packages/providers/src/capabilities/image.ts`): `IdentityRef` extended
  with optional `referenceImages: Buffer[]`. Workers populate this from
  storage; adapters decide what to do with it.
- [2026-05-04] [Phase 6] Image worker
  (`services/worker/src/workers/image.ts`): on every generation call,
  looks up `VisualIdentity` for the persona; if present and references
  exist, fetches the asset bytes from storage and calls
  `generateImageWithIdentity` instead of `generateImage`. Multi-image
  IPAdapter is a follow-up — currently only the first reference is used.
- [2026-05-04] [Phase 6] API endpoints:
  `POST /api/v1/personas/:id/visual-identity` (upserts the visual identity
  with N reference asset ids; verifies each asset exists in tenant and is
  type=image),
  `GET /api/v1/personas/:id/visual-identity`. RBAC same as persona admin.
- [2026-05-04] [Phase 6] `clampIPAdapterWeight()` helper bounds weight to
  `[0, 1.5]`. Documented sweet spot: 0.5–0.85.
- [2026-05-04] [Phase 6] `.env.example` documents the IPAdapter section
  and explains the required ComfyUI assets (custom node + IPAdapter
  weights + CLIP Vision encoder).

### Reproducible generations: optional seed in request

- [2026-05-03] [Phase 5/6/Debug] `generateImageRequest`
  (`packages/contracts/src/assets.ts`) and `createRenderJobRequest`
  (`packages/contracts/src/render-jobs.ts`) now accept an optional `seed`
  (int 0..2^31-1). When provided, the seed propagates through the
  payload to the image worker and into `LocalComfyImageProvider`. When
  omitted, behavior is unchanged: a random seed is generated per call.
- [2026-05-03] [Phase 5/6/Debug] Image worker
  (`services/worker/src/workers/image.ts`) accepts `seed?: number` on
  the job payload and forwards it to `adapter.generateImage(...)`. The
  adapter line that was always `input.seed ?? Math.random()` now finally
  receives the explicit seed when one is requested.
- [2026-05-03] [Phase 5/6/Debug] API routes (`/assets/image`,
  `/render-jobs`) splat `seed` into the payload only when defined, to
  avoid setting `seed: undefined` and tripping
  `exactOptionalPropertyTypes` typing.
- [2026-05-03] [Phase 5/6/Debug] Use case driving this: A/B testing the
  effect of LoRA strength, refiner ratio, model swap, etc., with
  identical initial noise so the only delta in the output comes from the
  parameter under test.

### Image quality — option #7 implemented (LoRA support)

- [2026-05-03] [Phase 6] Added LoRA support to `LocalComfyImageProvider`.
  When `COMFYUI_LORA` is set, an extra `LoraLoader` node (id `'12'`) is
  inserted between the `CheckpointLoaderSimple` and the encoders/sampler.
  Affects both model (UNet) and CLIP via `strength_model` / `strength_clip`
  using the same value.
- [2026-05-03] [Phase 6] LoRA works with both workflows:
  - Basic workflow: 8 nodes (was 7).
  - Refiner workflow: 12 nodes (was 11). LoRA applied only to the base
    stage; refiner CLIP/UNet stay clean (the standard recipe — applying a
    LoRA to the refiner usually degrades quality).
- [2026-05-03] [Phase 6] `clampLoraStrength()` helper bounds the value to
  `[-2, 2]`. Negative strength inverts the LoRA effect (occasionally useful).
  Default 0.8.
- [2026-05-03] [Phase 6] Schema adds `COMFYUI_LORA` (optional string) and
  `COMFYUI_LORA_STRENGTH` (number, default 0.8). Bootstrap wires both.
  `.env.example` documents both vars and the recipe.
- [2026-05-03] [Phase 6] Single-LoRA support only in this iteration.
  Multi-LoRA stacking (character + detail + style at once) is a follow-up
  if needed; the LoraLoader pattern extends naturally.

### Image quality — option #6 implemented (SDXL refiner pass)

- [2026-05-03] [Phase 6] Added refiner-pass support to
  `LocalComfyImageProvider`. Two-stage workflow: the base model runs
  steps `0..baseEnd` with `KSamplerAdvanced` and `return_with_leftover_noise`,
  then the refiner picks up the latent and finishes steps `baseEnd..total`.
  11-node ComfyUI graph when refiner is active; the original 7-node graph
  is preserved when refiner is unset.
- [2026-05-03] [Phase 6] Refactored `buildWorkflow` to dispatch between
  `buildBasicWorkflow` (single-stage, 7 nodes) and `buildRefinerWorkflow`
  (two-stage, 11 nodes). Cleaner than splicing nodes inline, easier to
  extend later (LoRA, IPAdapter, etc.).
- [2026-05-03] [Phase 6] Added `clampRatio()` helper (0.05–0.5) so an
  out-of-range `COMFYUI_REFINER_RATIO` can't break the workflow.
- [2026-05-03] [Phase 6] Refiner is opt-in: activates only when
  `COMFYUI_REFINER_MODEL` is set AND the profile is not `turbo`. Turbo +
  refiner combination is rejected with a logged warning (Turbo is designed
  for cfg=1 / few steps; refiner pass assumes standard sampling).
- [2026-05-03] [Phase 6] Schema (`packages/core/src/config/schema.ts`):
  added `COMFYUI_REFINER_MODEL` (optional string) and
  `COMFYUI_REFINER_RATIO` (number, default 0.2).
- [2026-05-03] [Phase 6] Bootstrap wires both env vars into the adapter
  constructor.
- [2026-05-03] [Phase 6] `.env.example` documents both vars.

### Image quality — option #5 implemented (premium sampling profile)

- [2026-05-03] [Phase 6] Added `premium` profile to `LocalComfyImageProvider`:
  35 steps, cfg 6.0, sampler `dpmpp_3m_sde_gpu`, scheduler `karras`.
  Targets fine skin/hair/fabric texture detail for SDXL fine-tunes.
  ~50% slower than `sdxl` profile per image. Same model family as `sdxl` —
  works with SDXL base and its fine-tunes.
- [2026-05-03] [Phase 6] Schema (`packages/core/src/config/schema.ts`):
  `COMFYUI_PROFILE` now accepts `turbo | sdxl | premium`. Default
  unchanged (`turbo`).
- [2026-05-03] [Phase 6] `.env.example` documents all three profiles with
  their step/cfg/sampler/scheduler combinations and use cases.
- [2026-05-03] [Phase 6] Activate by setting `COMFYUI_PROFILE=premium` in
  `.env` and restarting the suite. ComfyUI doesn't need a restart —
  workflow JSON changes per call.

### Image quality improvement catalog

- [2026-05-03] [Phase 6/Docs] Added
  `docs/setup/improving-image-generation-quality.md`. Catalog of 11
  independent options to push image generation past the current
  `sdxl` profile baseline:
  1. Better prompt suffix (skin pores, lens, lighting keywords).
  2. Stronger negative prompt (anti-CGI, anti-plastic skin).
  3. Switching the model (an SDXL fine-tune).
  4. Alternative VAE (sdxl-vae-fp16-fix).
  5. Premium sampling profile (dpmpp_3m_sde_gpu, 35 steps).
  6. SDXL refiner pass (the single biggest jump for skin/faces).
  7. Detail Tweaker XL LoRA (texture detail).
  8. FaceDetailer custom node (Impact Pack — regenerates faces).
  9. Hi-res fix (true 1080×1920 with denoise re-render).
  10. ControlNet (pose / depth / edge conditioning).
  11. IPAdapter (consistent identity across images — product-defining).

  Each entry has a one-line summary, speed cost, disk cost, whether code
  changes are needed, and install commands. Also includes a suggested
  ordering and combinations to avoid. Linked from
  `docs/setup/README.md` and `docs/README.md`.

  No code changes shipped with this entry — items 4–11 require the
  follow-up work outlined in the doc itself (env vars, workflow
  extensions, optional custom nodes).

### Sandboxed ComfyUI documentation moved into /docs/setup/

- [2026-05-02] [Phase 6/Docs] Added `docs/setup/sandboxed-comfyui-with-docker.md`
  as the canonical English guide for the Docker setup. Covers prerequisites,
  quickstart, day-to-day operation, model and custom-node management,
  hardening defaults, troubleshooting and how to pin a specific ComfyUI
  revision. Excludes migration content (was tied to a transient state, no
  longer relevant).
- [2026-05-02] [Phase 6/Docs] Rewrote `infra/comfyui/README.md` in English
  as a short operational quick-reference; defers to the doc above for
  rationale and depth.
- [2026-05-02] [Phase 6/Docs] Linked both ComfyUI install paths from
  `docs/setup/README.md` and `docs/README.md` so each is discoverable from
  the documentation map.

### Sandboxed ComfyUI under infra/comfyui/

- [2026-05-02] [Phase 6/Infra] Added `infra/comfyui/` with everything needed
  to run ComfyUI as a Docker container with GPU passthrough on WSL2:
  - `Dockerfile`: CUDA 12.1 base, Python venv, ComfyUI clone pinned by
    `--build-arg COMFYUI_REF`, runs as non-root user (uid=1000 to match
    typical WSL host UID for clean bind-mount ownership).
  - `docker-compose.yml`: bind to `127.0.0.1:8188` only, drops all Linux
    capabilities, `no-new-privileges`, NVIDIA runtime. Bind-mount volumes
    for `models/`, `custom_nodes/`, `output/`, `input/`, `user/` so state
    survives `compose down`.
  - `scripts/`: `start.sh` (build + up + readiness wait), `stop.sh`,
    `logs.sh`, `status.sh` (container + GPU + HTTP check), `shell.sh`,
    `download-model.sh` (refuses non-`.safetensors`, reports SHA256, prints
    the `.env` settings to use).
  - `.gitignore`: excludes everything heavy under the directory; `.gitkeep`
    files preserve the folder structure on fresh clones.
  - `README.md`: quickstart, model and custom-node management, troubleshooting,
    migration notes from the previous `comfy` user setup.
  No suite code changed — `LocalComfyImageProvider` keeps pointing at
  `127.0.0.1:8188`.

### ComfyUI sampling profiles + default negative prompt

- [2026-05-02] [Phase 6] `LocalComfyImageProvider` now exposes a `profile`
  knob (`turbo` | `sdxl`). `turbo` keeps the existing 4 steps / cfg 1 /
  euler_ancestral / normal config (for SDXL Turbo + Lightning checkpoints);
  `sdxl` switches to 25 steps / cfg 7 / dpmpp_2m / karras (for SDXL base and
  fine-tunes). Selected via `COMFYUI_PROFILE` env var, default `turbo` to
  preserve the existing setup.
- [2026-05-02] [Phase 6] Built-in default negative prompt added to
  `LocalComfyImageProvider` to suppress the most common SDXL failure modes
  (duplicate persons, deformed anatomy, extra limbs, blurry artifacts).
  Override via `COMFYUI_NEGATIVE_PROMPT` or per-call `input.negativePrompt`.
  Has stronger effect under the `sdxl` profile because cfg=7 obeys negative;
  has weak effect under `turbo` (cfg=1 mostly ignores it).
- [2026-05-02] [Phase 6] `capabilities()` of the ComfyUI adapter now reports
  the active profile in `notes`, so `GET /api/v1/vendors` shows it for
  operators.
- [2026-05-02] [Phase 6] Bootstrap wires the new options through:
  `packages/runtime/src/bootstrap.ts` reads `COMFYUI_PROFILE` and
  `COMFYUI_NEGATIVE_PROMPT` from config and passes them into the adapter
  constructor.

### Real ComfyUI workflow + asset materialization helper

- [2026-05-02] [Phase 6] Replaced the placeholder `buildWorkflow()` in
  `LocalComfyImageProvider` with a real SDXL Turbo grafo de 7 nodos
  (CheckpointLoaderSimple → CLIPTextEncode×2 → EmptyLatentImage → KSampler →
  VAEDecode → SaveImage). Turbo-specific knobs are non-negotiable: 4 steps,
  cfg 1.0, euler_ancestral, normal scheduler, denoise 1.0. Identity refs are
  logged-and-ignored because Turbo does not include IPAdapter natively.
- [2026-05-02] [Phase 6] Replaced the placeholder `parseAspect` in
  `LocalComfyImageProvider` with `sdxlDims()` returning SDXL-friendly
  resolutions (768×1344 for 9:16, 1024×1024 for 1:1, 1344×768 for 16:9,
  832×1024 for 4:5). Avoids the quality drop SDXL Turbo has at far-OOD
  resolutions like 1080×1920.
- [2026-05-02] [Phase 6] Added `services/worker/src/workers/_asset-bytes.ts`
  exporting `materializeAssetBody(storagePath)`. Resolves provider-returned
  paths to actual bytes: HTTP URLs are fetched, `file://` URLs are read from
  disk, opaque mock strings pass through unchanged. Centralizes the logic so
  no worker has to think about "is this a URL or a key".
- [2026-05-02] [Phase 6] Applied `materializeAssetBody` in five workers that
  used to do `Buffer.from(storagePath)`: `image.ts`, `voice.ts`, `video.ts`,
  `lipsync.ts`, `composite.ts`. Bug they fixed: with a real local provider
  (ComfyUI returning `/view?...` URLs, ffmpeg returning `file://...`),
  `Buffer.from(storagePath)` was storing the URL/path string as bytes
  instead of the actual binary, so downstream stages would see garbage.
  Mocks still work unchanged.
- [2026-05-02] [Phase 6] Updated `image.ts` content type from
  `application/octet-stream` to `image/png` since SDXL Turbo's `SaveImage`
  always emits PNGs.

### Documentation additions

- [2026-05-02] [Phase 6/Docs] Added `docs/setup/` directory with an index
  (`docs/setup/README.md`) and the full operational guide
  `docs/setup/local-image-generation-comfyui.md`. The guide covers the
  hardened install pattern: dedicated WSL2 `comfy` user (zero-perf-cost
  isolation), no custom nodes, only `.safetensors` models, bind to
  `127.0.0.1`, plus troubleshooting for the known `apt_pkg`
  post-hook warning, GPU detection, and adapter wiring. Linked from
  `docs/README.md` Documentation Map.

### Verification & finalization

- [2026-05-02] [Phase 10] **Done**: `npm install`, `npm run typecheck`,
  `npm run build`, `npm test`, `npm run lint` all green.
  - 8 tests pass, including the full vertical-slice integration test
    (`services/api/src/app.test.ts`) covering persona → idea → script →
    image → identity → voice → composite → review approve → publish →
    analytics ingest → optimization run → proposal exists.
- [2026-05-02] [Phase 10] **Done**: rewrote `README.md` covering combined-mode
  quick start, end-to-end vertical slice walkthrough with `curl` commands,
  ComfyUI enablement, ffmpeg setup, manual-export publishing, configuration
  knobs added in Phases 6/10, what's mocked vs real, known limitations,
  next steps.
- [2026-05-02] [Phase 10] **Done**: created `runbooks/` with R-01 through R-10
  (DLQ growth, vendor outage, budget breach, review backlog, publish auth
  expired, identity-deny-list breach, GPU saturation, storage unavailable,
  optimization misfire, compliance fail spike) + index `runbooks/README.md`
  with owner table.
- [2026-05-02] [Phase 10] **Bug fix during verification**: `Router.call`
  threw `NotFoundError` synchronously when a configured vendor wasn't
  registered (e.g., `manual-export` in test env), bypassing the fallback
  chain. Wrapped `registry.get()` in a try/catch inside the candidate loop
  so missing adapters log and continue. — `packages/routing/src/router.ts`.
- [2026-05-02] [Phase 10] **Bug fix during verification**: `Persona.reviewPolicy`
  / `vendorPolicy` Zod schemas produced types incompatible with
  `exactOptionalPropertyTypes`. Cast at the route boundary —
  `services/api/src/http/routes/index.ts:51-52`.
- [2026-05-02] [Phase 10] **Bug fix during verification**: replaced an
  `import()` type annotation with a top-level `import type` to satisfy the
  `consistent-type-imports` lint rule —
  `services/api/src/http/routes/index.ts`.

### API service expansion (Phases 2/5/7/8/9)

- [2026-05-02] [Phase 9] Added `POST /api/v1/optimization/run`,
  `GET /api/v1/optimization/proposals?personaId=...`, and
  `POST /api/v1/optimization/proposals/:id/activate` —
  `services/api/src/http/routes/index.ts` — operator-driven optimization loop
  that enqueues the optimization worker and surfaces the resulting
  `OptimizationProposal` rows. Auto-apply remains gated by
  `FEATURE_OPTIMIZATION_AUTO_APPLY` (default off).
- [2026-05-02] [Phase 9] Added analytics endpoints:
  `POST /api/v1/analytics/posts/:postId` (manual ingest, with snapshot dedup),
  `GET /api/v1/analytics/posts/:postId`,
  `POST /api/v1/analytics/refresh/:postId` (enqueue `analytics.pull`) —
  `services/api/src/http/routes/index.ts` — covers both manual entry and
  worker-driven pull.
- [2026-05-02] [Phase 8] Added publishing surface:
  `POST /api/v1/publishing-accounts`, `POST /api/v1/schedules`,
  `GET /api/v1/schedules`, `DELETE /api/v1/schedules/:id`,
  `POST /api/v1/posts` (enqueues the publish worker),
  `GET /api/v1/posts/:id` —
  `services/api/src/http/routes/index.ts` — review-gated; rejects scheduling
  if the asset has any pending or rejected `ReviewTask`.
- [2026-05-02] [Phase 7] Added review surface:
  `GET /api/v1/reviews?status=pending`,
  `POST /api/v1/reviews/:id/approve`,
  `POST /api/v1/reviews/:id/reject` (with `regenerate` flag) —
  `services/api/src/http/routes/index.ts` — reject also marks the asset
  `rejected` so downstream stages cannot pick it up.
- [2026-05-02] [Phase 5] Added pipeline triggers:
  `POST /api/v1/content-ideas` (enqueues `idea-generation`),
  `POST /api/v1/scripts` (enqueues `script-generation`),
  `POST /api/v1/assets/image` / `/voice` / `/video`,
  `POST /api/v1/render-jobs` (parallel image+voice with delayed composite),
  `GET /api/v1/render-jobs/:id` (returns per-stage status from RenderJob rows),
  `GET /api/v1/assets/:id` (returns metadata + signed URL).
- [2026-05-02] [Phase 2] Added persona/idea/script CRUD:
  `POST /personas`, `GET /personas`, `GET /personas/:id`,
  `POST /personas/:id/activate`,
  `POST /content-ideas/:id/approve`,
  `GET /scripts/:id`, `POST /scripts/:id/approve`. All write endpoints
  enforce role checks and tenant scoping at the repository layer.
- [2026-05-02] [Phase 4] Added prompt admin endpoints:
  `GET /prompts`, `GET /prompts/:templateId/versions`,
  `POST /prompts/:templateId/versions`,
  `POST /prompts/versions/:versionId/activate`.
- [2026-05-02] [Phase 3/10] Added operational endpoints: `GET /vendors`,
  `POST /vendors/:capability/:vendor/test`, `GET /costs/summary`,
  `GET /costs/records`, `GET /budgets` (live utilization vs caps),
  `GET /audit`.
- [2026-05-02] [Phase 2] Added `services/api/src/auth/middleware.ts` —
  bearer-token auth (`Bearer <tenantHandle>:<role1,role2>`). Falls back to the
  seeded `default` tenant when an unknown handle is presented in dev. Real
  deployments swap for JWT verification via the secret manager.
- [2026-05-02] [Phase 2] Added `services/api/src/auth/context.ts` — `AuthContext`,
  `Role` type, and Fastify request-augmentation declaring `request.auth` and
  `request.correlationId`. Routes call `requireAuth` / `requireRole`.
- [2026-05-02] [Phase 7] Updated `services/api/src/app.ts` — wires the auth
  middleware as a `preHandler` hook, propagates `tenantId` into the
  `AsyncLocalStorage` log context, returns RFC 7807 `Unauthorized` / `Forbidden`
  problem details for 401/403.
- [2026-05-02] [Phase 5] Updated `services/api/src/http/routes/health.ts` —
  `/readyz` checks the configured storage adapter and reports the
  ComfyUI image adapter health when registered.
- [2026-05-02] [Phase 5] Updated `services/api/src/composition.ts` —
  delegates to the new `@aivg/runtime` package via `bootstrapRuntime`.
- [2026-05-02] [Phase 10] Updated `services/api/src/main.ts` — added combined
  mode (`SERVICE_NAME=all` or `AIVG_RUN_WORKERS=true`) that imports
  `@aivg/worker` and registers all stage workers in the API process. Same
  composition rules as the standalone worker, so split deployment is bit-for-bit
  equivalent.
- [2026-05-02] [Phase 5] Removed obsolete files:
  `services/api/src/http/routes/personas.ts`,
  `services/api/src/http/routes/render-jobs.ts`,
  `services/api/src/app.test.ts` (Phase 1 stub) — replaced by the new big-route
  module and a vertical-slice integration test.
- [2026-05-02] [Phase 9] Added `services/api/src/app.test.ts` — full
  end-to-end vertical-slice test: persona → idea → approve → script → approve →
  render-job (image+voice+composite) → review approve → publishing account →
  schedule → post → analytics ingest → optimization run → proposal exists.
- [2026-05-02] [Phase 2/10] Updated `services/api/package.json` — added deps
  on every internal package + `@aivg/worker`; added `dev:all` script
  (`AIVG_RUN_WORKERS=true`).
- [2026-05-02] [Phase 2] Updated `services/api/tsconfig.json` — added project
  references for every new internal package + `services/worker`.

### Worker service implementation (Phases 5/6/8/9)

- [2026-05-02] [Phase 9] `services/worker/src/workers/optimization.ts` — reads
  `PublishedPost` + latest `AnalyticsSnapshot` per persona, scores by
  `views`/`watchTime`/`engagement`, persists an `OptimizationProposal` in
  `draft` with rationale + evidence. Auto-apply is **off** by default; the
  proposal must be `activated` via API.
- [2026-05-02] [Phase 9] `services/worker/src/workers/analytics.ts` — pulls
  metrics via `AnalyticsProvider`, dedups against `(postId, capturedAt)` to
  satisfy the idempotency requirement.
- [2026-05-02] [Phase 8] `services/worker/src/workers/publish.ts` — enforces
  the review gate (rejects if any pending/rejected `ReviewTask` exists),
  marks schedule `publishing` → `published`, persists `PublishedPost`, audits
  the action.
- [2026-05-02] [Phase 7] `services/worker/src/workers/review.ts` — no-op
  consumer of the `review` queue. Real review tasks are created synchronously
  by upstream workers (identity, composite). Queue exists so a future
  shadow-review dispatcher fits without code surgery.
- [2026-05-02] [Phase 6] `services/worker/src/workers/composite.ts` — picks the
  best base asset (validated image or generated video) + audio + (future)
  subtitles, builds a `Timeline`, calls `EditingProvider`, persists a composite
  `VideoAsset`, creates a review task at the `composite` stage.
- [2026-05-02] [Phase 6] `services/worker/src/workers/subtitle.ts` — transcribes
  the audio asset and calls `renderSubtitles` to produce SRT/VTT.
- [2026-05-02] [Phase 6] `services/worker/src/workers/lipsync.ts` — combines a
  validated identity image with the voice audio via `AvatarLipsyncProvider` and
  persists the resulting talking-avatar `VideoAsset`.
- [2026-05-02] [Phase 6] `services/worker/src/workers/video.ts` — builds a
  prompt from the script's hook + beats and calls `VideoProvider.generateFromPrompt`.
- [2026-05-02] [Phase 5] `services/worker/src/workers/voice.ts` — concatenates
  hook + beats + cta, calls `VoiceProvider.synthesize`, persists `AudioAsset`
  with deterministic storage key.
- [2026-05-02] [Phase 5] `services/worker/src/workers/identity.ts` — calls
  `FaceConsistencyProvider.score`, marks the image `validated` or `rejected`
  per `IDENTITY_SCORE_THRESHOLD`, creates a review task on rejection.
- [2026-05-02] [Phase 5] `services/worker/src/workers/image.ts` — calls
  `ImageProvider.generateImage`, writes binaries via `StorageProvider.put` at a
  deterministic key from `@aivg/orchestrator`'s `storageKey()`, dedups via
  `assets.findByDeterministicKey`, persists `ImageAsset`, **chains identity
  validation** (this is the worker self-chain pattern).
- [2026-05-02] [Phase 5] `services/worker/src/workers/script.ts` — renders the
  `scripts.generate` template, calls the LLM, persists one `Script` per
  variant, marks the seed `ContentIdea` as `used`.
- [2026-05-02] [Phase 5] `services/worker/src/workers/idea.ts` — renders the
  `ideas.generate` template, calls the LLM via the router, persists N
  `ContentIdea` rows in `proposed`, audits each insert.
- [2026-05-02] [Phase 5] `services/worker/src/workers/_helpers.ts` — generic
  `registerStageWorker(runtime, queue, fn)` helper: marks the `RenderJob` as
  `running` → `succeeded`/`failed`, propagates correlation/pipeline ids into
  the log context, normalizes error classification.
- [2026-05-02] [Phase 5] `services/worker/src/workers/index.ts` — single
  `registerAllWorkers(runtime)` entry that registers each stage worker once.
  Both standalone worker and combined-mode API call this.
- [2026-05-02] [Phase 5] Rewrote `services/worker/src/main.ts` — uses
  `bootstrapRuntime` and `registerAllWorkers`; removes the Phase 1 placeholder
  composition.
- [2026-05-02] [Phase 5] Removed obsolete files:
  `services/worker/src/composition.ts` (superseded by `@aivg/runtime`),
  `services/worker/src/workers/placeholder.ts`,
  `services/worker/src/workers/placeholder.test.ts`.
- [2026-05-02] [Phase 5] Updated `services/worker/package.json` — added deps on
  every internal package; **exposed `dist/workers/index.js` via `exports`** so
  `services/api` can `import { registerAllWorkers } from '@aivg/worker'` for
  combined mode.
- [2026-05-02] [Phase 5] Updated `services/worker/tsconfig.json` — added
  references to every new internal package.

### `@aivg/runtime` — composition root (new package)

- [2026-05-02] [Phase 6] `packages/runtime/src/bootstrap.ts` — single
  `bootstrapRuntime({ config, logger })` that wires:
  - in-memory persistence + default tenant seed,
  - prompt seed (`seedDefaultPrompts`),
  - the capability registry with mock + local providers (ComfyUI, ffmpeg,
    manual-export, local-fs storage) registered conditionally on env config,
  - routing policy with safe fallback chains: real → local → mock,
  - circuit breaker + budget guard,
  - router, in-memory job bus, pipeline orchestrator,
  - prompt registry.
  Every service (api, worker, combined) calls this with the same config so
  composition is identical regardless of deploy mode.
- [2026-05-02] [Phase 6] `packages/runtime/src/runtime.ts` — `Runtime` type
  exposing all wired deps as a flat record.
- [2026-05-02] [Phase 6] `packages/runtime/src/index.ts`,
  `packages/runtime/package.json`, `packages/runtime/tsconfig.json` —
  workspace plumbing.

### Local providers (Phase 6)

- [2026-05-02] [Phase 6] `packages/providers/src/local/local-storage.ts` —
  `LocalStorageProvider`: filesystem-backed `StorageProvider`. Activated when
  `LOCAL_ASSET_STORAGE_PATH` is set.
- [2026-05-02] [Phase 6/8] `packages/providers/src/local/manual-export-publishing.ts`
   — `ManualExportPublishingProvider`: writes a "publish package" JSON
  (asset reference + caption + hashtags + disclosure + suggested time) to a
  local export directory and returns a synthetic post id. **This is the safe
  default publishing provider.** No platform automation; operator publishes
  manually respecting the platform's terms of service.
- [2026-05-02] [Phase 6] `packages/providers/src/local/ffmpeg-editing.ts` —
  `FfmpegEditingProvider`: spawns `ffmpeg` to combine a base image/video with
  an audio track. Writes the timeline JSON next to the output for
  reproducibility. Health check runs `ffmpeg -version`. Falls back to the mock
  via the router fallback chain.
- [2026-05-02] [Phase 6] `packages/providers/src/local/comfyui-image.ts` —
  `LocalComfyImageProvider`: HTTP adapter to a locally running ComfyUI. POSTs a
  workflow to `/prompt`, polls `/history/:promptId`. Health check hits
  `/system_stats`. Returns view URLs. Operators replace the placeholder
  `buildWorkflow()` with their own (Flux / SDXL / IPAdapter) before serious use.
- [2026-05-02] [Phase 6] `packages/providers/src/local/index.ts` — barrel
  export. Updated `packages/providers/src/index.ts` to re-export the local barrel.

### `@aivg/orchestrator` — pipeline stage chain (new package)

- [2026-05-02] [Phase 5] `packages/orchestrator/src/pipeline.ts` — `Pipeline`
  class. Maps `PipelineStage` to `QueueName`, persists a `RenderJob` per stage
  transition, exposes `enqueueStage`, `markRunning`, `markSucceeded`,
  `markFailed`, `createReviewTask`, `audit`, `defaultReviewMode`, and
  `startPipelineRun`. Workers consume via the `_helpers.ts` wrapper.
- [2026-05-02] [Phase 5] `packages/orchestrator/src/storage-keys.ts` —
  `storageKey({ tenantId, personaId, pipelineRunId, stage, filename })` —
  deterministic object-storage key per the doc convention. Drives idempotency.
- [2026-05-02] [Phase 5] `packages/orchestrator/src/index.ts`,
  `packages/orchestrator/package.json`, `packages/orchestrator/tsconfig.json`.

### `@aivg/routing` — router, retry, breaker, budget (new package)

- [2026-05-02] [Phase 3/10] `packages/routing/src/budget-guard.ts` —
  `BudgetGuard.check({ tenantId, personaId?, assetId?, estimatedCostUSD })`.
  Computes per-asset / per-persona-daily / per-tenant-monthly utilization via
  the cost ledger and denies the call if the cap would be breached. Router
  consults this before every provider call when an estimate is provided.
- [2026-05-02] [Phase 3] `packages/routing/src/router.ts` — `Router.call()`
  resolves the candidate vendor list (default + fallback), skips circuits that
  are open, runs `withRetry`, records cost via the `CostLedger`, emits
  telemetry. Halts fallback on `Validation` / `ContentRefused` /
  `PolicyRejected`. Continues fallback on `Transient` / `RateLimited`.
- [2026-05-02] [Phase 3] `packages/routing/src/circuit-breaker.ts` —
  `CircuitBreakerRegistry`: per-(capability, vendor) state, opens when the
  rolling error rate exceeds `CIRCUIT_BREAKER_ERROR_RATE_PCT`, closes after
  `CIRCUIT_BREAKER_COOLDOWN_SEC`.
- [2026-05-02] [Phase 3] `packages/routing/src/retry.ts` — `withRetry()`:
  exponential backoff with bounded jitter; honors `error.retryable` from
  `@aivg/core`'s `AppError` taxonomy.
- [2026-05-02] [Phase 3] `packages/routing/src/index.ts`,
  `packages/routing/package.json`, `packages/routing/tsconfig.json`.

### `@aivg/prompts` — registry, renderer, seeds (new package)

- [2026-05-02] [Phase 4] `packages/prompts/src/seed.ts` — `seedDefaultPrompts()`:
  loads ten templates as `1.0.0` `active`: `persona.creation`,
  `ideas.generate`, `scripts.generate`, `images.prompt`, `voice.script`,
  `video.brief`, `captions.generate`, `analytics.review`,
  `optimization.proposal`, `compliance.review`. Idempotent against re-runs.
- [2026-05-02] [Phase 4] `packages/prompts/src/registry.ts` — `PromptRegistry`:
  `resolve(name, { tenantId, pinnedVersion })`, `render`, `stage`, `activate`
  (auto-deprecates the previous active version), `createVersion`, `listTemplates`,
  `listVersions`, `filter(category)`.
- [2026-05-02] [Phase 4] `packages/prompts/src/renderer.ts` — pure
  `renderPrompt(version, variables)`: validates against the variable schema
  (required keys, type checks, `additionalProperties` enforcement), substitutes
  `{{var}}` and `{{nested.var}}`, returns `{ rendered, systemPrompt, hash }`.
  Hash is recorded for cache analysis per the doc.
- [2026-05-02] [Phase 4] `packages/prompts/src/index.ts`,
  `packages/prompts/package.json`, `packages/prompts/tsconfig.json`.

### `@aivg/persistence` — in-memory repositories (new package)

- [2026-05-02] [Phase 2] `packages/persistence/src/in-memory/bundle.ts` —
  `createInMemoryPersistence()` returns a `PersistenceBundle` with a working
  implementation of every domain port: `tenants`, `personas`, `personaVersions`,
  `contentIdeas`, `scripts`, `assets`, `renderJobs`, `reviewTasks`,
  `complianceChecks`, `publishingAccounts`, `publishingSchedules`,
  `publishedPosts`, `analyticsSnapshots`, `costLedger`, `experiments`,
  `experimentVariants`, `vendorProviders`, `vendorCredentials`, `auditLog`,
  `promptTemplates`, `promptVersions`, `optimizationProposals`. Enforces
  composite indexes (`(tenantId, handle)` for personas), de-dup
  (`AnalyticsSnapshot.exists`), and `findByDeterministicKey` lookups for
  asset idempotency. Designed to be swapped for Postgres without changing
  business code (every consumer depends on the port, never the impl).
- [2026-05-02] [Phase 2] `packages/persistence/src/in-memory/_helpers.ts` —
  `paginate(items, query)` with opaque numeric cursor.
- [2026-05-02] [Phase 2] `packages/persistence/src/index.ts`,
  `packages/persistence/package.json`, `packages/persistence/tsconfig.json`.

### `@aivg/domain` extensions (Phase 2)

- [2026-05-02] [Phase 2] `packages/domain/src/ports/repositories.ts` —
  expanded with: `TenantRepository`, `ComplianceCheckRepository`,
  `ExperimentRepository`, `ExperimentVariantRepository`,
  `VendorProviderRepository`, `VendorCredentialRepository`,
  `AuditLogRepository`, `PromptTemplateRepository`, `PromptVersionRepository`,
  `OptimizationProposalRepository`. Existing ports gained
  `findByDeterministicKey`, `listByPersona`, `listByTenant`, `findByPlatformId`,
  `exists`, `sumByAsset`, `listByTenant` etc. as needed by Phase 5–9 workers.
- [2026-05-02] [Phase 2] `packages/domain/src/index.ts` — re-exports the new
  `tenant`, `experiment`, `vendor-provider`, `audit`, `prompt`, `budget`
  modules.
- [2026-05-02] [Phase 2] `packages/domain/src/budget/index.ts` —
  `BudgetUtilization`, `BudgetGuardDecision` types.
- [2026-05-02] [Phase 4] `packages/domain/src/prompt/index.ts` —
  `PromptCategory`, `PromptVersionStatus`, `PromptTestCase`, `PromptTemplate`,
  `PromptVersion`, `OptimizationProposal`.
- [2026-05-02] [Phase 7] `packages/domain/src/audit/index.ts` —
  `AuditAction` (closed enum spanning every meaningful state transition),
  `AuditLogEntry` with `actorId: Uuid | 'system'`.
- [2026-05-02] [Phase 3] `packages/domain/src/vendor-provider/index.ts` —
  `VendorProvider`, `VendorCredentialReference`, statuses.
- [2026-05-02] [Phase 9] `packages/domain/src/experiment/index.ts` —
  `Experiment`, `ExperimentVariant`, dimensions, statuses.
- [2026-05-02] [Phase 2] `packages/domain/src/tenant/index.ts` — `Tenant` entity.

### Core configuration (Phases 2/6/10)

- [2026-05-02] [Phase 6/10] `packages/core/src/config/schema.ts` — added
  `LOCAL_IMAGE_PROVIDER_ENABLED`, `COMFYUI_BASE_URL`, `COMFYUI_MODEL`,
  `LOCAL_ASSET_STORAGE_PATH`, `FFMPEG_PATH`, `MANUAL_EXPORT_DIR`,
  `IDENTITY_SCORE_THRESHOLD`, `PUBLISHING_DEFAULT_VENDOR`,
  `ANALYTICS_DEFAULT_VENDOR`. `SERVICE_NAME` now accepts `all` for combined
  dev mode.
- [2026-05-02] [Phase 6] `.env.example` updated with the same vars and
  documentation comments. Defaults remain mock-only / no-secret.

### Workspace plumbing

- [2026-05-02] `tsconfig.json` (root) — added project references to all new
  packages so `tsc -b` from root builds the dependency graph.
- [2026-05-02] `vitest.config.ts` — added aliases for every new package and
  for `@aivg/worker` (points at `services/worker/src/workers/index.ts` so the
  api integration test can import the worker registration). Bumped
  `testTimeout` to 20s for the vertical-slice test.
- [2026-05-02] `package.json` (root) — added `dev:all` script.

---

## Phase 1 — Bootstrap (already shipped before this work)

- [2026-04-30] [Phase 1] Workspace skeleton:
  - root `package.json` with npm workspaces,
  - `tsconfig.base.json` with strict + `exactOptionalPropertyTypes`,
  - `.eslintrc.json`, `.prettierrc`, `.editorconfig`, `.gitignore`,
  - `.env.example`, `vitest.config.ts`,
  - `infra/docker/Dockerfile.{api,worker}`, `infra/docker-compose.yml`,
  - `.github/workflows/ci.yml`,
  - `README.md`.
- [2026-04-30] [Phase 1] `packages/core` — `config` (Zod loader, fail-fast),
  `logger` (pino + AsyncLocalStorage correlation), `errors` (canonical taxonomy
  + RFC 7807 mapping), `ids` (uuid + prefixed), `result` (Result type). Tests
  for config and logger.
- [2026-04-30] [Phase 1] `packages/domain` — entity types (`Persona`,
  `ContentIdea`, `Script`, `Asset`, `RenderJob`, `ReviewTask`,
  `PublishingAccount` / `Schedule` / `Post`, `AnalyticsSnapshot`, `CostRecord`)
  + initial repository ports.
- [2026-04-30] [Phase 1] `packages/providers` — capability interfaces
  (LLM / image / face-consistency / voice / video / lipsync / subtitle /
  editing / publishing / analytics / storage), one mock per capability,
  `CapabilityRegistry` with routing policy.
- [2026-04-30] [Phase 1] `packages/queue` — `JobBus` port, `QUEUE_TOPOLOGY`
  (per-queue retry + concurrency), `nextDelayMs` jitter helper,
  `InMemoryJobBus` honoring concurrency / retry / dead-letter routing.
- [2026-04-30] [Phase 1] `packages/contracts` — Zod request/response schemas
  for every public DTO + RFC 7807 problem detail.
- [2026-04-30] [Phase 1] `services/api` — Fastify entry, correlation-id
  middleware, JSON error handler, `/healthz`, `/readyz`,
  placeholder `POST /api/v1/personas`, `POST /api/v1/render-jobs`. 5 smoke
  tests.
- [2026-04-30] [Phase 1] `services/worker` — placeholder handler registered on
  every pipeline queue. 1 drain test.

---

## Conventions for future entries

- One bullet per logical change; group by package/service section.
- Tag the phase the change belongs to (`[Phase 5]`).
- Mention the file path so the reader can jump straight to it.
- Briefly note **why** the change was made (constraint, doc requirement,
  follow-up to a previous phase, bug fix).
- Mark unfinished work with **Pending** so the next iteration can pick it up.
- When undoing or replacing earlier work, log both the removal and the
  replacement.
