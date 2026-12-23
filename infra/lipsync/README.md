# Lipsync (Wav2Lip)

Local lipsync server: image (PNG/JPG) + audio (WAV) → mp4 of the face talking.
Wav2Lip via FastAPI on port `127.0.0.1:8021`.

## Why Wav2Lip (and not SadTalker / MuseTalk)

| Model | Status |
|---|---|
| **Wav2Lip** | Only model with a viable **CPU** path on a laptop where ComfyUI already saturates the 8 GB GPU. Slower (~30-60 s per 5 s of output) but real talking-head video. |
| SadTalker | Only HTTP wrapper is GPU-only and unmaintained (2023 fork). |
| MuseTalk | Better quality but **no CPU mode** — would compete with ComfyUI for VRAM. |

If/when you free up VRAM (or move ComfyUI to another box), swap to MuseTalk via [`ruxir-ig/MuseTalk-API`](https://github.com/ruxir-ig/MuseTalk-API) — keep the adapter interface identical so it's a config-only swap.

## License

- This wrapper: Apache-2.0, like the rest of the repository.
- **Wav2Lip itself, code and weights: personal, research and non-commercial use only.**
  Same situation as XTTS-v2. For production, swap to D-ID / HeyGen
  (cloud) or train a commercially-licensed face-restoration model.

## Quickstart

```bash
cd infra/lipsync
./scripts/start.sh
```

First run **builds the image** — downloads PyTorch CPU (~1 GB) + Wav2Lip
weights from the HF mirror (~440 MB) + system deps. Total ~10-15 min.
Subsequent starts: <10 s.

You'll see:
```
[start] Wav2Lip ready: http://127.0.0.1:8021
{
    "status": "ok",
    "model": "wav2lip_gan",
    "device": "cpu",
    "checkpoint_present": true
}
```

## API

| Endpoint | Use |
|---|---|
| `GET /health` | Liveness |
| `POST /lipsync` (multipart `image`, `audio`) | Sync — returns mp4 binary. Use only for short clips (<10 s). |
| `POST /lipsync/async` (same payload) | Returns `{job_id, rel_output}`. The mp4 is written to `./output/<job_id>/result.mp4` (bind-mounted). |
| `GET /lipsync/jobs/{id}` | `{state: queued|running|done|error, ...}`. |

The TypeScript adapter (`packages/providers/src/local/wav2lip-lipsync.ts`)
uses **async** because CPU runs are 30-90 s — longer than typical HTTP
keep-alive behind any reverse proxy.

## Activate in the suite

In the project root `.env`:

```bash
LOCAL_LIPSYNC_PROVIDER_ENABLED=true
WAV2LIP_BASE_URL=http://localhost:8021
LIPSYNC_DEFAULT_VENDOR=local-wav2lip   # otherwise sits as fallback
```

Restart the suite. The pipeline now enqueues a `lipsync` stage between
`image+voice` and `composite`. The composite worker already prefers a
VideoAsset (lipsync output) over the static image, so no other change
is needed.

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Build (first time) + start container |
| `./scripts/stop.sh` | Stop, keep image + checkpoints |
| `./scripts/logs.sh` | Tail logs |
| `./scripts/test.sh <img> <wav>` | One-shot smoke test (synchronous) |
| `curl http://127.0.0.1:8021/health` | Liveness check |

## Performance tuning

- **CPU first generation is slow** (face_alignment loading takes 5-10 s).
  Subsequent generations in the same container are ~30 % faster.
- For a 5 s audio @ 25 fps you'll get ~125 frames; expect 30-60 s on
  CPU (8-core), depending on face size.
- The `--nosmooth` flag is on by default in `server.py` — tighter sync
  but slightly more jittery. Drop it in `_run_wav2lip()` if you want
  smoother but slightly less precise lip motion.

## Enabling GPU (12 GB+ VRAM only)

You'd need: a base image with CUDA (e.g. `nvidia/cuda:12.1.1-runtime`),
the matching `torch==2.2.2+cu121` wheel, and the docker-compose `deploy.resources.reservations.devices` block. Not the path for a single
8 GB laptop card sharing with ComfyUI.

## Troubleshooting

**`Checkpoint missing`** — the HF mirror download failed at build time.
Drop `wav2lip_gan.pth` into `./checkpoints/` manually (Google Drive
mirror in the [Wav2Lip README](https://github.com/Rudrabha/Wav2Lip#getting-the-weights))
and `docker compose restart lipsync`.

**`Wav2Lip exit 1: ... face not detected`** — the image either has no
detectable face or is too small. Wav2Lip's S3FD detector wants a face
that's at least ~100 px on the short side. Increase the image
resolution upstream (or use a tighter framing / closer crop).

**Generations take > 90 s on a short audio** — first generation always
loads model weights (5-10 s overhead). After that, increase
`WAV2LIP_TIMEOUT_MS` in `.env` if needed (default 600000, 10 minutes).

**Out-of-memory on the host** — Wav2Lip CPU mode peaks at ~2 GB RAM per
frame batch. If host RAM is tight, drop the parallel batching in
`inference.py` (the wrapper doesn't expose this knob yet).
