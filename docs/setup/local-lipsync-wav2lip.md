# Local Lipsync (Wav2Lip)

Local lipsync server: image (PNG/JPG) + audio (WAV) → mp4 of the persona's
face talking. Wav2Lip behind a thin FastAPI wrapper on
`127.0.0.1:8021`. Used as a stage between `voice` and `composite`; when
it succeeds, the composite worker picks up the generated VideoAsset
and uses it as the visual base instead of the static image.

Adapter:
[`packages/providers/src/local/wav2lip-lipsync.ts`](../../packages/providers/src/local/wav2lip-lipsync.ts).
Container: [`infra/lipsync/`](../../infra/lipsync/).

## Why Wav2Lip (and not SadTalker / MuseTalk)

| Model | Why not |
|---|---|
| SadTalker | Only HTTP wrapper is GPU-only and unmaintained (2023). |
| MuseTalk (Tencent, 2024) | Better quality but **no CPU mode** — would compete with ComfyUI for VRAM. |
| Wav2Lip (2020) | **Only model with a viable CPU path** when ComfyUI already saturates an 8 GB GPU. Slower (~30–90 s per 5 s clip on CPU) and lower visual fidelity, but real talking-head video. |

When you free up VRAM (e.g., by moving ComfyUI to a rented GPU box),
swap to MuseTalk or D-ID. The adapter contract is small — one new file.

## License caveat

- **Wav2Lip, code and weights: personal, research and non-commercial use only.**
  Same situation as XTTS-v2. For commercial production, swap to D-ID
  or HeyGen, or train a commercially-licensed face-restoration model.

## Quickstart

```bash
cd infra/lipsync
./scripts/start.sh
```

First run:
1. Builds the Docker image (~3–5 min — Python deps, no model download).
2. Downloads `wav2lip_gan.pth` (~436 MB) and `s3fd.pth` (~85 MB) into
   `./checkpoints/` from a Hugging Face mirror. Idempotent — skipped
   on subsequent runs.
3. Starts the container with the checkpoints bind-mounted in.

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

## Activate in the suite

In the project root `.env`:

```bash
LOCAL_LIPSYNC_PROVIDER_ENABLED=true
WAV2LIP_BASE_URL=http://localhost:8021
WAV2LIP_OUTPUT_DIR=infra/lipsync/output
LIPSYNC_DEFAULT_VENDOR=local-wav2lip
```

Restart the suite (API + worker). The render-job pipeline will now
enqueue a `lipsync-render` stage. The composite worker prefers the
lipsync VideoAsset (`base = video ?? image`), so no other change is
needed.

## How it talks to the suite

```
suite (host)                       container (aivg-lipsync)
─────────────                      ────────────────────────
adapter sends multipart            POST /lipsync/async
   {image, audio}                  → enqueues, returns job_id
                                   (server.py runs ffmpeg to convert
                                    audio to 16 kHz mono PCM —
                                    Wav2Lip's audio.melspectrogram
                                    silently breaks on other rates)
adapter polls every 2 s            GET  /lipsync/jobs/{id}
                                   → state: queued | running | done | error
adapter reads result file by path  /app/output/{job_id}/result.mp4
   (bind-mounted to host           → host: infra/lipsync/output/{job_id}/result.mp4
    ./output dir)
```

The async endpoint exists because CPU runs are 30–90 s — longer than
typical HTTP keep-alive behind any reverse proxy. Sync endpoint
(`POST /lipsync`) also exists for testing.

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Build (first time) + start container |
| `./scripts/stop.sh` | Stop, keep image + checkpoints |
| `./scripts/logs.sh` | Tail container logs |
| `./scripts/test.sh <img> <wav>` | One-shot synchronous smoke test (returns mp4) |
| `curl http://127.0.0.1:8021/health` | Liveness check |

## Performance

- First generation in a new container is slow (5–10 s overhead loading
  the model + face detector).
- Subsequent generations: 30–60 s for 5 s of output on an 8-core CPU.
- For 30 s of audio, expect ~3–5 min on CPU.

## Known patches in the Dockerfile

Wav2Lip's `audio.py` calls `librosa.filters.mel(sample_rate, n_fft, ...)`
with positional args. **librosa 0.10 made these keyword-only**, so the
upstream call dies with `TypeError: mel() takes 0 positional arguments`.
The Dockerfile applies a one-line `sed` patch after `git clone` to
rewrite that call. Confirmed across upstream issues #465, #471, #489,
#727 and PR #710. No dependency downgrade needed.

## Audio normalization

`server.py` runs `ffmpeg -ar 16000 -ac 1 -c:a pcm_s16le` on every
upload before invoking `inference.py`. XTTS produces 24 kHz, ElevenLabs
22050 Hz — Wav2Lip's mel-spectrogram path assumes 16 kHz mono and
produces cryptic numpy errors otherwise. This transcode is upstream of
the `audio.py` patch and addresses a different bug class.

## Troubleshooting

**`checkpoint_present: false`** — the bind-mounted `./checkpoints/` is
empty. Re-run `./scripts/start.sh`; it downloads the .pth files into
the host directory before starting the container. If the HF mirror
404s, the script tries fallback URLs; if all fail, drop the file
manually into `./checkpoints/wav2lip_gan.pth` and `s3fd.pth`.

**Lipsync stage keeps failing with `mel = audio.melspectrogram(wav)`** —
the librosa patch did not apply during build. Verify with:
```bash
docker exec aivg-lipsync grep "sr=hp.sample_rate" /app/Wav2Lip/audio.py
```
If empty, force a clean rebuild: `docker compose build --no-cache`.

**`Wav2Lip job failed: ... face not detected`** — the input image's
face is too small for the S3FD detector (needs ≥100 px on the short
side). Increase the upstream image resolution, or use a tighter
framing in the SDXL prompt.

**Lipsync silently never produces a VideoAsset, but no error in the
DB** — check the worker logs for `circuit open; skipping vendor`. The
router opens the lipsync circuit after several consecutive failures.
Restart the worker to reset the circuit.

**Pipeline gets stuck for ~30 min waiting for lipsync** — the composite
worker is **not** supposed to wait for lipsync; it's best-effort and
runs in parallel. If composite is blocked, check that you are on the
current code (composite.ts no longer throws TransientError when the
lipsync job is mid-retry).

## Path to scale

| Option | Move from | Move to | Cost | Effort |
|---|---|---|---|---|
| **D-ID API** (cloud) | local-wav2lip | new `did-lipsync.ts` | $5–30/mo | 1 day |
| **HeyGen API** (cloud) | local-wav2lip | new `heygen-lipsync.ts` | $30–100/mo | 1 day |
| **MuseTalk on rented GPU** (still self-host) | local-wav2lip | new `musetalk-lipsync.ts` | ~$5/mo @ 15 h GPU | 3 days |

The contract (`AvatarLipsyncProvider.renderTalkingHead`) is small.
Swap-in is a new adapter under `packages/providers/src/<vendor>/`,
register in `bootstrap.ts`, and change `LIPSYNC_DEFAULT_VENDOR`.
