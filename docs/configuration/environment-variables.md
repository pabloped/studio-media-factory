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
| `NODE_ENV` | yes | `development`, `staging`, `production`. |
| `SERVICE_NAME` | yes | `api` or `worker`. |
| `LOG_LEVEL` | no | `debug`, `info`, `warn`, `error`. Default `info`. |
| `PORT` | conditional | API only. |
| `BASE_URL` | yes | Public URL (e.g. `https://api.example.com`). |
| `ALLOWED_ORIGINS` | no | CORS, comma-separated. |

## Database

| Var | Required | Description |
|---|---|---|
| `DATABASE_URL` | **no** | PostgreSQL connection string. **Optional** — when unset, the suite uses 100% in-memory persistence (state lost on restart). When set, MVP entities (tenants, personas, visual identities, voice profiles, assets) persist via Postgres; the other ~18 entity types remain in-memory until ported on demand. See [`/docs/setup/postgres-persistence.md`](../setup/postgres-persistence.md). |
| `DATABASE_POOL_MAX` | no | Max connections. Default 10. |
| `DATABASE_SSL` | no | `true` / `false`. Default false. |
| `POSTGRES_PASSWORD` | conditional | Used by `infra/postgres/docker-compose.yml` at first DB creation. Match what's in `DATABASE_URL`. |

## Queue / Redis

| Var | Required | Description |
|---|---|---|
| `REDIS_URL` | yes | Redis connection string. |
| `QUEUE_PREFIX` | no | Prefix for queue keys (per env). |
| `QUEUE_DEFAULT_ATTEMPTS` | no | Default max retry attempts. |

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
| `COMFYUI_NEGATIVE_PROMPT` | no | Override the built-in default negative prompt. |
| `COMFYUI_REFINER_MODEL` | no | Activates the SDXL refiner two-stage workflow. |
| `COMFYUI_REFINER_RATIO` | no | Fraction of steps the refiner takes. Default 0.2. |
| `COMFYUI_LORA` | no | LoRA filename in `models/loras/`. |
| `COMFYUI_LORA_STRENGTH` | no | Default 0.8. |
| `COMFYUI_TIMEOUT_MS` | no | HTTP+poll timeout for ComfyUI calls. Default 300000 (5 min). |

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
| `COMFYUI_FACEDETAILER_ENABLED` | no | Default false. Activates the two-pass FaceDetailer + SAM workflow. |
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

## Video Providers

| Var | Required | Description |
|---|---|---|
| `VIDEO_VENDOR_W_API_KEY` | conditional | |
| `VIDEO_DEFAULT_VENDOR` | yes | |

## Avatar / Lipsync Providers

| Var | Required | Description |
|---|---|---|
| `LIPSYNC_VENDOR_L_API_KEY` | conditional | |
| `LIPSYNC_DEFAULT_VENDOR` | yes | |

## Subtitle / Editing Providers

| Var | Required | Description |
|---|---|---|
| `SUBTITLE_VENDOR_S_API_KEY` | conditional | |
| `EDITING_VENDOR_E_BASE_URL` | conditional | Remote renderer if not local ffmpeg. |
| `FFMPEG_PATH` | no | Local fallback path. |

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
| `COST_PER_ASSET_USD_DEFAULT` | yes | Default per-asset budget. |
| `COST_PER_PERSONA_DAILY_USD_DEFAULT` | yes | |
| `COST_TENANT_MONTHLY_USD_DEFAULT` | yes | |
| `RATE_LIMIT_DEFAULT_RPS` | no | |
| `VENDOR_DEFAULT_CONCURRENCY` | no | |
| `CIRCUIT_BREAKER_ERROR_RATE_PCT` | no | Default 25. |
| `CIRCUIT_BREAKER_COOLDOWN_SEC` | no | Default 120. |

## Feature Flags

| Var | Required | Description |
|---|---|---|
| `FEATURE_OPTIMIZATION_AUTO_APPLY` | no | Default `false`. |
| `FEATURE_VOICE_CLONING` | no | Default `false`. |
| `FEATURE_MULTI_TENANT_POOLED` | no | Default `true`. |

## Validation

A schema (e.g. Zod / class-validator) at boot enforces:

- Required vars present.
- URL fields are valid URLs.
- Numeric fields parseable.
- Enum fields restricted.
- Conditional vars (e.g. `LLM_VENDOR_A_API_KEY`) required only when the vendor is enabled in `VendorProvider` config.
