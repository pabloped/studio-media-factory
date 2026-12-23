# Whisper (word-by-word captions)

Local speech-to-text server: audio → the time of every spoken word.
whisper.cpp behind a small FastAPI wrapper on `127.0.0.1:8022`. The
subtitle step uses these times for the word-by-word caption styles
(`tiktok-yellow`, `tiktok-cyan`, `tiktok-green`). The `classic` style does
not need this service.

## Quickstart

```bash
cd infra/whisper
./scripts/start.sh
```

First run downloads the model `ggml-medium.en.bin` (~1.5 GB) into
`./models/` and builds the image (~3-5 min). Later starts are fast.

When ready you'll see `[start] Whisper ready: http://127.0.0.1:8022`.

The default model is **English only**. Other languages are not set up.

## Activate in the suite

In the project root `.env`:

```bash
LOCAL_WHISPER_PROVIDER_ENABLED=true
WHISPER_BASE_URL=http://localhost:8022
```

Restart the suite. Then set a word-by-word style in the spec file:

```json
"captionStyle": "tiktok-yellow"
```

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Download the model (first time) + build + start |
| `./scripts/stop.sh` | Stop, keep image + model |
| `./scripts/logs.sh` | Tail logs |
| `./scripts/test.sh <wav>` | One-shot transcription smoke test |
| `curl http://127.0.0.1:8022/health` | Liveness check |

## API

| Endpoint | Use |
|---|---|
| `GET /health` | Liveness and the loaded model |
| `POST /transcribe` (multipart `audio`) | Returns the language, the model and the list of words with their times |

## Settings

| Var | Where | Description |
|---|---|---|
| `LOCAL_WHISPER_PROVIDER_ENABLED` | root `.env` | Default false. Turns the provider on. |
| `WHISPER_BASE_URL` | root `.env` | `http://localhost:8022`. Required when the provider is on. |
| `WHISPER_TIMEOUT_MS` | root `.env` | HTTP timeout. Default 600000 (10 minutes). |

## Folder layout

```
infra/whisper/
├── Dockerfile
├── docker-compose.yml
├── server.py                   # the FastAPI wrapper
├── scripts/                    # operational helpers
├── models/                     # model file (~1.5 GB, NOT in git)
└── output/                     # one folder per job (NOT in git)
```

## Hardening defaults

- Network: `127.0.0.1:8022` only.
- CPU only. It does not use the GPU.
- This container does not drop Linux capabilities yet.

## Reset / cleanup

```bash
docker compose down              # remove only the container
rm -rf models/*.bin              # delete the model (~1.5 GB recovered)
```
