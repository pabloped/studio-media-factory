# Environment Variables

> **Never commit real secrets.** This document lists variable names, shapes, and intent. Real values live in your secret manager and per-environment `.env` files.

## Loading Strategy

```mermaid
flowchart LR
    SRC[Secret Manager] --> RUN[Runtime]
    ENV[(.env per env)] --> RUN
    DEF[/.env.example/] -. defines schema .-> ENV
    RUN --> APP[App boots]
    APP -- missing required --> FAIL[Fail fast]
```

- All variables required by the app are validated at boot.
- Missing required variables fail the process immediately with a clear error.
- Optional variables fall back to documented defaults.

## Variable Categories

```mermaid
flowchart TB
    A[App / Service]
    DB[Database]
    Q[Queue / Redis]
    OBJ[Object Storage]
    SEC[Secret Manager]
    LLM[LLM Providers]
    IMG[Image Providers]
    VOI[Voice Providers]
    VID[Video Providers]
    LS[Lipsync Providers]
    SUB[Subtitle Providers]
    PUB[Publishing Platforms]
    AN[Analytics]
    LIM[Cost / Rate Limits]
    FF[Feature Flags]
```

## Application

| Var | Required | Description |
|---|---|---|
| `NODE_ENV` | no | `development`, `staging`, `production`, `test`. Default `development`. |
| `SERVICE_NAME` | yes | `api`, `worker`, or `all` (API and workers in one process). `npm run dev:all` also starts the workers with any of these values. Running the API and the workers apart does not work yet: with `api` alone, jobs wait and are never made, and the app warns about it when it starts. |
| `LOG_LEVEL` | no | `debug`, `info`, `warn`, `error`. Default `info`. |
| `PORT` | conditional | API only. |
| `HOST` | no | Address the API listens on. Default `127.0.0.1`, which accepts connections from this machine only. The app container sets `0.0.0.0` inside the container and publishes the port on `127.0.0.1`. |
| `BASE_URL` | yes | Public URL (e.g. `https://api.example.com`). |
| `ALLOWED_ORIGINS` | no | CORS, comma-separated. |

## API keys

Every request to `/api/v1` sends one of these as `Authorization: Bearer <key>`. Create both with `./scripts/setup-api-keys.sh`, which writes a random value of 64 hexadecimal characters for each key that is missing and never changes one that is set. The app reads them when it starts.

| Var | Required | Description |
|---|---|---|
| `API_KEY_OPERATOR` | yes | Key for the daily work: personas, scripts, images, videos, reviews and costs. The scripts in `scripts/` use it. At least 32 characters. |
| `API_KEY_ADMIN` | yes | Key that can also read the audit log, list and test providers, and change prompt versions. At least 32 characters, and different from the operator key. |
| `MCP_HTTP_KEY` | no | Not read by the app. The key a client sends to the [MCP server](../setup/mcp-server.md#connect-over-http) when it listens on HTTP. At least 32 characters, and different from the operator key. The same script creates it. |

The scripts read the operator key from `.env`. Two variables, set in the terminal and not in `.env`, change that:

| Var | Description |
|---|---|
| `SMF_API_KEY` | Used in place of `API_KEY_OPERATOR`, for example to run the scripts against an app whose `.env` is somewhere else. |
| `SMF_ENV_FILE` | Path of the env file the scripts read. Default: `.env` at the root of the repository. |

The [MCP server](../setup/mcp-server.md) reads the same two, and one more:

| Var | Description |
|---|---|
| `SMF_API_URL` | Address of the app the MCP server calls, without `/api/v1`. Default: `http://localhost:3000`. |
| `SMF_MCP_LEVEL` | How much the tools may do: `create` (default), `review` or `publish`. |
| `SMF_VOICE_SAMPLES_DIR` | Absolute path of a folder of `.wav` recordings a voice may be cloned from. Not set by default. |

## Database

| Var | Required | Description |
|---|---|---|
| `DATABASE_URL` | **no** | PostgreSQL connection string. **Optional** — when unset, the suite uses 100% in-memory persistence (state lost on restart). When set, MVP entities (tenants, personas, visual identities, voice profiles, assets) persist via Postgres; the other ~18 entity types remain in-memory until ported on demand. See [`/docs/setup/postgres-persistence.md`](../setup/postgres-persistence.md). |
| `DATABASE_POOL_MAX` | no | Max connections. Default 10. |
| `DATABASE_SSL` | no | `true` / `false`. Default false. |
| `DATABASE_AUTO_MIGRATE` | no | Default true: the app brings the database to the schema of the code when it starts. Set it to `false` to apply migrations by hand with `npm run db:migrate -w @aivg/persistence`. |
| `TEST_DATABASE_URL` | no | Read by the tests only, never by the app. A Postgres server for the tests to create their own databases on. See [Postgres persistence](../setup/postgres-persistence.md#tests-against-postgres). |
| `POSTGRES_PASSWORD` | conditional | Used by `infra/postgres/docker-compose.yml` at first DB creation. Match what's in `DATABASE_URL`. |

## Queue / Redis

For local use nothing has to run behind `REDIS_URL`, the `STORAGE_*` values
or `SECRETS_BACKEND`. The variables marked "yes" must still have a value, and
`.env.example` gives each one a placeholder that works.

| Var | Required | Description |
|---|---|---|
| `REDIS_URL` | yes | Redis connection string. Not used: the queue is in memory. |
| `QUEUE_BACKEND` | no | `in-memory`, the default and the only queue there is today. The queue lives in the process of the app, so the API and the workers run together. The app does not start with `redis`. |
| `QUEUE_PREFIX` | no | Prefix for queue keys (per env). |
| `QUEUE_DEFAULT_ATTEMPTS` | no | Default max retry attempts. |

## Local storage and export

| Var | Required | Description |
|---|---|---|
| `LOCAL_ASSET_STORAGE_PATH` | no | Absolute folder for images, audio and videos. Needed for real files on your machine. The shell scripts read it from `.env` to print where a finished video is; a value exported in the terminal takes priority. |
| `MANUAL_EXPORT_DIR` | no | Folder where publishing writes the package you post by hand. When unset, the manual export provider is not registered. |
| `PUBLISHING_DEFAULT_VENDOR` | no | Default `manual-export`. |
| `ANALYTICS_DEFAULT_VENDOR` | no | Default `mock`. |
| `IDENTITY_SCORE_THRESHOLD` | no | Face-match score below which an image goes to review. Default 0.65. The check itself is still a placeholder. |
| `COMPOSITE_INITIAL_DELAY_MS` | no | How long the lip-sync stage waits before its first try, so the image and voice can finish. Default 30000. |

## Object Storage

| Var | Required | Description |
|---|---|---|
| `STORAGE_ENDPOINT` | yes | S3-compatible endpoint URL. |
| `STORAGE_REGION` | yes | |
| `STORAGE_BUCKET` | yes | |
| `STORAGE_ACCESS_KEY_ID` | yes | |
| `STORAGE_SECRET_ACCESS_KEY` | yes | |
| `STORAGE_SIGNED_URL_TTL_SEC` | no | Default 900. |

## Secret Manager

| Var | Required | Description |
|---|---|---|
| `SECRETS_BACKEND` | yes | `aws_sm`, `gcp_sm`, `vault`, `env` (dev only). |
| `SECRETS_PREFIX` | no | Path prefix for secrets. |

## LLM Providers

### Cloud (illustrative — wire when needed)

| Var | Required | Description |
|---|---|---|
| `LLM_VENDOR_A_API_KEY` | conditional | Required if vendor A enabled. |
| `LLM_VENDOR_A_BASE_URL` | no | Override endpoint. |
| `LLM_VENDOR_B_API_KEY` | conditional | |
| `LLM_DEFAULT_VENDOR` | yes | Default routing key (set to `local-ollama` to make Ollama primary). |

### Local: Ollama (text + structured)

When `LOCAL_LLM_PROVIDER_ENABLED=true && OLLAMA_BASE_URL` set, the suite
registers `LocalOllamaProvider`. See
[`/docs/setup/local-llm-ollama.md`](../setup/local-llm-ollama.md).

| Var | Required | Description |
|---|---|---|
| `LOCAL_LLM_PROVIDER_ENABLED` | no | Default false. Toggles registration of the local Ollama adapter. |
| `OLLAMA_BASE_URL` | conditional | E.g. `http://localhost:11434`. Required when local provider enabled. |
| `OLLAMA_MODEL` | no | Model name in the local cache. Default `llama3.2:3b`. Must be pulled with `./scripts/pull.sh <model>`. |
| `OLLAMA_TIMEOUT_MS` | no | HTTP timeout for generations. Default 120000. Increase for larger models on CPU. |

### Hosted (Claude API)

Optional, off by default, and the only provider that is not local. It is used
only where it is named and is never a fallback. See
[`/docs/setup/hosted-llm-claude.md`](../setup/hosted-llm-claude.md).

| Var | Required | Description |
|---|---|---|
| `ANTHROPIC_LLM_PROVIDER_ENABLED` | no | Default false. Registers the Claude API adapter, vendor `anthropic`. |
| `ANTHROPIC_API_KEY` | no | The API key. Not needed when you signed in with `ant auth login`. |
| `ANTHROPIC_MODEL` | no | Default `claude-haiku-5-5`, the cheapest current model. |
| `ANTHROPIC_MAX_TOKENS` | no | Most tokens of one answer. Default 16000. |
| `ANTHROPIC_EFFORT` | no | `low`, `medium`, `high`, `xhigh` or `max`. Not set: the default of the model. |
| `ANTHROPIC_TIMEOUT_MS` | no | Timeout of one request. Default 600000. |

## Agent

A model that works on a goal by calling the tools of the app. See
[`/docs/setup/agent.md`](../setup/agent.md).

| Var | Required | Description |
|---|---|---|
| `AGENT_LLM_VENDOR` | no | The provider that answers: `anthropic`, `local-ollama` or `mock`. Not set: the default language model and its fallbacks. |
| `AGENT_MODEL` | no | A model other than the default of the provider. |
| `AGENT_LEVEL` | no | `create` (default), `review` or `publish`: how much the agent may do. |
| `AGENT_MAX_STEPS` | no | Model calls in one run. Default 30. |
| `AGENT_MAX_COST_USD` | no | Cost of the model calls of one run. Default 0.5. |
| `AGENT_MAX_DURATION_SEC` | no | Length of one run. Default 1800. |
| `AGENT_MAX_WAIT_SEC` | no | The longest the agent waits for a job in one tool call. Default 600. |
| `AGENT_VOICE_SAMPLES_DIR` | no | Absolute path of a folder of `.wav` recordings the agent may clone a voice from. Not set by default. |

## Image Providers

### Cloud (illustrative — wire when needed)

| Var | Required | Description |
|---|---|---|
| `IMAGE_VENDOR_X_API_KEY` | conditional | |
| `IMAGE_VENDOR_X_BASE_URL` | no | |
| `IMAGE_DEFAULT_VENDOR` | yes | Routing key for the default image provider. |

### Local: ComfyUI HTTP adapter

When `LOCAL_IMAGE_PROVIDER_ENABLED=true && COMFYUI_BASE_URL` set, the
suite registers `LocalComfyImageProvider` and routes through it. See
[`/docs/setup/sandboxed-comfyui-with-docker.md`](../setup/sandboxed-comfyui-with-docker.md).

| Var | Required | Description |
|---|---|---|
| `LOCAL_IMAGE_PROVIDER_ENABLED` | no | Default false. Toggles registration of the local ComfyUI adapter. |
| `COMFYUI_BASE_URL` | conditional | E.g. `http://localhost:8188`. Required when local provider enabled. |
| `COMFYUI_MODEL` | conditional | Exact filename of the SDXL checkpoint in `models/checkpoints/`. |
| `COMFYUI_PROFILE` | no | `sdxl` (default), `turbo`, or `premium`. |
| `COMFYUI_STEPS` | no | Sampling steps, from 1 to 150. Replaces the value of the profile. |
| `COMFYUI_CFG` | no | CFG scale, from 0 to 30. Replaces the value of the profile. |
| `COMFYUI_SAMPLER` | no | ComfyUI sampler name, for example `dpmpp_2m_sde`. Replaces the value of the profile. |
| `COMFYUI_SCHEDULER` | no | ComfyUI scheduler name, for example `karras`. Replaces the value of the profile. |
| `COMFYUI_NEGATIVE_PROMPT` | no | Override the built-in default negative prompt. Applies to images requested on their own, unless the request sends its own `negativePrompt`; the images of a video use a fixed negative prompt and ignore it. |
| `COMFYUI_REFINER_MODEL` | no | Activates the SDXL refiner two-stage workflow. |
| `COMFYUI_REFINER_RATIO` | no | Fraction of steps the refiner takes. Default 0.2. |
| `COMFYUI_LORA` | no | LoRA filename in `models/loras/`. |
| `COMFYUI_LORA_STRENGTH` | no | Default 0.8. |
| `COMFYUI_TIMEOUT_MS` | no | HTTP+poll timeout for ComfyUI calls. Default 300000 (5 min). Set it higher than the time one image takes: when it fires, the image is requested again and the one ComfyUI finishes late is not saved. |

#### IPAdapter (multi-image identity / style transfer)

| Var | Required | Description |
|---|---|---|
| `COMFYUI_IPADAPTER_MODEL` | no | IPAdapter weights filename. |
| `COMFYUI_CLIP_VISION_MODEL` | no | CLIP Vision encoder filename. |
| `COMFYUI_IPADAPTER_WEIGHT` | no | 0.5–0.85 sweet spot. Default 0.7. |

#### InstantID (face identity transfer)

| Var | Required | Description |
|---|---|---|
| `COMFYUI_INSTANTID_MODEL` | no | InstantID adapter filename. |
| `COMFYUI_INSTANTID_CONTROLNET` | no | InstantID ControlNet filename. |
| `COMFYUI_INSTANTID_WEIGHT` | no | Identity adapter strength. Default 0.8. |
| `COMFYUI_INSTANTID_CN_STRENGTH` | no | ControlNet (face landmarks) strength. Default 0.65. |
| `COMFYUI_INSTANTID_END_AT` | no | Fraction of sampling InstantID is active. 1.0 = full duration. 0.4–0.5 releases body composition. Default 1.0. |

#### FaceDetailer two-pass (refines face region with InstantID identity)

| Var | Required | Description |
|---|---|---|
| `COMFYUI_FACEDETAILER_ENABLED` | no | Default false. Activates the FaceDetailer + SAM pass, which makes each face again with more detail. Works with or without InstantID. |
| `COMFYUI_FACEDETAILER_BBOX_MODEL` | no | YOLO bbox detector model. Default `bbox/face_yolov8m.pt`. |
| `COMFYUI_FACEDETAILER_SAM_MODEL` | no | SAM model for mask refinement. Default `sam_vit_b_01ec64.pth`. |
| `COMFYUI_FACEDETAILER_DENOISE` | no | Inpaint denoise. Default 0.5. |
| `COMFYUI_FACEDETAILER_WILDCARD` | no | Override the positive prompt for the face inpaint. |

#### Hi-res Fix (re-sample at higher resolution for more facial detail)

| Var | Required | Description |
|---|---|---|
| `COMFYUI_HIRESFIX_ENABLED` | no | Default false. Activates upscale + re-sample after pass 1. |
| `COMFYUI_HIRESFIX_SCALE` | no | Upscale factor 1.05–2.5. Default 1.5. |
| `COMFYUI_HIRESFIX_DENOISE` | no | Re-sample denoise. Default 0.4. |

Identity stack catalog: [`/docs/setup/improving-image-generation-quality.md`](../setup/improving-image-generation-quality.md).

## Voice Providers

### Cloud (illustrative — wire when needed)

| Var | Required | Description |
|---|---|---|
| `VOICE_VENDOR_V_API_KEY` | conditional | |
| `VOICE_DEFAULT_VENDOR` | yes | Routing key for the default voice provider. |

### Local: XTTS-v2 (zero-shot voice cloning)

When `LOCAL_VOICE_PROVIDER_ENABLED=true && XTTS_BASE_URL` set, the suite
registers `LocalXTTSVoiceProvider`. License caveat: weights are CPML
(non-commercial); for prod commercial use swap to Piper / ElevenLabs.
See [`/docs/setup/local-voice-xtts.md`](../setup/local-voice-xtts.md).

| Var | Required | Description |
|---|---|---|
| `LOCAL_VOICE_PROVIDER_ENABLED` | no | Default false. Toggles registration of the local XTTS adapter. |
| `XTTS_BASE_URL` | conditional | E.g. `http://localhost:8020`. Required when local provider enabled. |
| `XTTS_DEFAULT_LANGUAGE` | no | ISO language code (`en`, `es`, `fr`, etc.). Default `en`. |
| `XTTS_TIMEOUT_MS` | no | HTTP timeout for synthesis. Default 60000 (60 s). Increase for very long lines. |
| `XTTS_SPEAKERS_DIR` | conditional | Absolute path of `infra/xtts/speakers`, the folder of voice samples. Required to clone a voice: the app saves the sample there for XTTS to read. |
| `XTTS_MAX_CHARS_PER_CHUNK` | no | Longest text sent to XTTS in one call. Longer text is split by sentence and joined again. Default 220. |
| `XTTS_CHUNK_SILENCE_MS` | no | Silence between the joined pieces. Default 80. |
| `VOICE_POSTPROCESS_ENABLED` | no | Default false. Evens out the loudness of the voice with ffmpeg; adds about 1 s per clip. |

## Video Providers

| Var | Required | Description |
|---|---|---|
| `VIDEO_VENDOR_W_API_KEY` | conditional | |
| `VIDEO_DEFAULT_VENDOR` | yes | Leave on `mock`. There is no real video provider; videos are built from still images. |

## Avatar / Lipsync Providers

| Var | Required | Description |
|---|---|---|
| `LIPSYNC_VENDOR_L_API_KEY` | conditional | |
| `LIPSYNC_DEFAULT_VENDOR` | yes | `mock`, or `local-wav2lip` to make Wav2Lip the first choice. |

### Local: Wav2Lip

See [`infra/lipsync/README.md`](../../infra/lipsync/README.md).

| Var | Required | Description |
|---|---|---|
| `LOCAL_LIPSYNC_PROVIDER_ENABLED` | no | Default false. Turns the lip-sync stage on, together with `WAV2LIP_BASE_URL`. |
| `WAV2LIP_BASE_URL` | conditional | E.g. `http://localhost:8021`. Required when the provider is on. |
| `WAV2LIP_OUTPUT_DIR` | no | Folder where the container writes its videos. Default `infra/lipsync/output`. |
| `WAV2LIP_TIMEOUT_MS` | no | Default 600000 (10 minutes). |

## Subtitle / Editing Providers

| Var | Required | Description |
|---|---|---|
| `SUBTITLE_VENDOR_S_API_KEY` | conditional | |
| `SUBTITLE_DEFAULT_VENDOR` | yes | `mock`, or `local-ffmpeg-subtitle` for real captions. |
| `EDITING_DEFAULT_VENDOR` | yes | `mock`, or `local-ffmpeg` for real video assembly. |
| `EDITING_VENDOR_E_BASE_URL` | conditional | Remote renderer if not local ffmpeg. |
| `FFMPEG_PATH` | no | Path of the ffmpeg binary, e.g. `/usr/bin/ffmpeg`. Needed by the two local ffmpeg vendors. |
| `FFMPEG_VIDEO_CODEC` | no | `auto` (default: NVIDIA, then Intel, then CPU), `h264_nvenc`, `h264_qsv` or `libx264`. |
| `FFMPEG_PRESET` | no | Encoder preset. Empty uses a fast default for the codec. |
| `FFMPEG_THREADS` | no | Default 0 (automatic). |
| `FFMPEG_QUALITY` | no | Lower is better; 18 to 28 is typical. Default 23. |

### Local: whisper.cpp (word-by-word captions)

See [`infra/whisper/README.md`](../../infra/whisper/README.md).

| Var | Required | Description |
|---|---|---|
| `LOCAL_WHISPER_PROVIDER_ENABLED` | no | Default false. |
| `WHISPER_BASE_URL` | conditional | E.g. `http://localhost:8022`. Required when the provider is on. |
| `WHISPER_TIMEOUT_MS` | no | Default 600000 (10 minutes). |

## Background music

See [`infra/music/README.md`](../../infra/music/README.md).

| Var | Required | Description |
|---|---|---|
| `MUSIC_DEFAULT_VENDOR` | no | Default `mock`. Set `local-music-library` to use your tracks. |
| `MUSIC_LIBRARY_DIR` | conditional | Absolute path of the folder with tracks and their tag files. Required for `local-music-library`. |

## Publishing Platforms (illustrative)

| Var | Required | Description |
|---|---|---|
| `PUBLISH_PLATFORM_A_CLIENT_ID` | conditional | |
| `PUBLISH_PLATFORM_A_CLIENT_SECRET` | conditional | |
| `PUBLISH_PLATFORM_A_REDIRECT_URL` | conditional | |
| `PUBLISH_DEFAULT_TIMEZONE` | yes | E.g. `UTC`. |

## Analytics Providers

| Var | Required | Description |
|---|---|---|
| `ANALYTICS_PULL_INTERVAL_SCHEDULE` | no | Cron-style schedule. |
| `ANALYTICS_VENDOR_X_API_KEY` | conditional | |

## Webhook Secrets

| Var | Required | Description |
|---|---|---|
| `WEBHOOK_INBOUND_SECRET` | yes | Validates inbound platform/vendor signatures. |
| `WEBHOOK_OUTBOUND_SIGNING_KEY` | no | Signs outbound notifications. |

## Cost & Rate Limits

| Var | Required | Description |
|---|---|---|
| `COST_PER_ASSET_USD_DEFAULT` | yes | Spending cap for one asset, in USD. |
| `COST_PER_PERSONA_DAILY_USD_DEFAULT` | yes | Spending cap for one persona in a day. |
| `COST_TENANT_MONTHLY_USD_DEFAULT` | yes | Spending cap for a month. |

The three caps are read, and the check against them exists, but no call asks for it yet: today they do not stop anything. The cost of every call is recorded. The [agent](../setup/agent.md#limits) has a spending limit of its own for each run, `AGENT_MAX_COST_USD`, which does act.
| `RATE_LIMIT_DEFAULT_RPS` | no | |
| `VENDOR_DEFAULT_CONCURRENCY` | no | |
| `CIRCUIT_BREAKER_ERROR_RATE_PCT` | no | Default 25. |
| `CIRCUIT_BREAKER_COOLDOWN_SEC` | no | Default 120. |

## Feature Flags

| Var | Required | Description |
|---|---|---|
| `FEATURE_OPTIMIZATION_AUTO_APPLY` | no | Default `false`. |
| `FEATURE_VOICE_CLONING` | no | Default `false`. Not read by any code yet: voice cloning with XTTS works whatever the value is. |
| `FEATURE_MULTI_TENANT_POOLED` | no | Default `true`. |

## Validation

A schema (e.g. Zod / class-validator) at boot enforces:

- Required vars present.
- URL fields are valid URLs.
- Numeric fields parseable.
- Enum fields restricted.
- Conditional vars (e.g. `LLM_VENDOR_A_API_KEY`) required only when the vendor is enabled in `VendorProvider` config.
