# Sandboxed XTTS-v2 (voice cloning TTS)

XTTS-v2 (Coqui's text-to-speech with zero-shot voice cloning) running as
a Docker container. It runs on the CPU by default; see
[CPU or GPU](#cpu-or-gpu). The suite reads
`XTTS_BASE_URL` from the project root `.env` and routes voice generation
to this service via HTTP. Wrapper:
[`daswer123/xtts-api-server`](https://github.com/daswer123/xtts-api-server).

## Quickstart

```bash
cd infra/xtts
./scripts/start.sh                                   # pulls image + starts
./scripts/upload-voice.sh mara /path/to/mara.wav     # register a voice
```

First run downloads ~2 GB of model weights — takes 5-10 min depending on
your connection. Subsequent starts: ~30 s.

When ready you'll see `[start] XTTS ready: http://127.0.0.1:8020`.
Open the API docs at http://127.0.0.1:8020/docs to explore endpoints.

## CPU or GPU

The container does not ask for the GPU. On a card with 8 GB, XTTS and
ComfyUI together need more memory than the card has, which slows image
generation and can end in CUDA errors. On the CPU the voice is slower:
several minutes for a 40-second narration.

To run XTTS on the GPU, when the card has memory to spare:

1. In [`Dockerfile`](Dockerfile), change `"-d", "cpu"` to `"-d", "cuda"`
   in the `CMD`.
2. In [`docker-compose.yml`](docker-compose.yml), uncomment the `deploy`
   and `environment` blocks.
3. Rebuild and start: `docker compose build && docker compose up -d`.

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Start container + wait for ready |
| `./scripts/stop.sh` | Stop without removing data |
| `./scripts/logs.sh` | Tail logs |
| `./scripts/upload-voice.sh <name> <wav>` | Register a voice clone |

## Voice samples

XTTS does **zero-shot cloning** — no training step. To register a voice:

1. Record (or extract from an existing audio) **10-30 seconds** of clean
   speech of the target speaker.
2. Convert to **WAV, mono, 22050 Hz** (the canonical format):
   ```bash
   ffmpeg -i mara_raw.mp3 -ar 22050 -ac 1 mara.wav
   ```
3. Upload:
   ```bash
   ./scripts/upload-voice.sh mara mara.wav
   ```
4. List registered voices: `curl http://127.0.0.1:8020/speakers`

The voice is now usable as `mara` in synthesis calls. Files live in
`./speakers/` (bind mount) and survive `docker compose down`.

### Sample quality matters

- **Bad sample = bad clone.** Background music, multiple speakers,
  reverb all degrade the clone. 30 seconds of clean podcast-style audio
  is ideal.
- **No need for "training data"** — XTTS extracts the speaker embedding
  on the fly from the sample. One sample is enough.

## Synthesize text → audio

```bash
curl -X POST http://127.0.0.1:8020/tts_to_audio/ \
  -H "Content-Type: application/json" \
  -d '{
    "text": "Hola, soy Mara. Bienvenidos a mi canal.",
    "speaker_wav": "mara",
    "language": "es"
  }' \
  --output mara_hello.wav
```

Languages supported: `en`, `es`, `fr`, `de`, `it`, `pt`, `pl`, `tr`,
`ru`, `nl`, `cs`, `ar`, `zh-cn`, `ja`, `hu`, `ko`, `hi` (17 total).

## Folder layout

```
infra/xtts/
├── docker-compose.yml
├── .gitignore                  # excludes model cache + speakers
├── README.md                   # this file
├── scripts/                    # operational helpers
├── xtts_models/                # XTTS-v2 weights (~2 GB, NOT in git)
├── speakers/                   # voice sample WAVs (NOT in git, may be PII)
└── output/                     # generated audio (NOT in git)
```

## Hardening defaults

- Network: `127.0.0.1:8020` only.
- Capabilities: all dropped (`cap_drop: ALL`).
- `no-new-privileges:true` blocks privilege escalation.
- Voice samples are **bind-mounted** outside the container — operators
  control PII storage explicitly, not embedded in image layers.

## License heads-up — important for production

The XTTS-v2 model weights are released under the **Coqui Public Model
License (CPML 1.0.0)** which **restricts commercial use**. The wrapper
code itself is MPL-2.0 (permissive). For commercial deployment:

| Option | Free? | Quality | Voice cloning |
|---|---|---|---|
| **XTTS-v2** (this) | Local dev only | Very good | Yes (zero-shot) |
| **Piper** | Free, commercial OK | Good | No (pre-trained voices) |
| **F5-TTS** | Free, MIT | Very good | Yes (zero-shot) |
| **ElevenLabs** | $5-22/mo | Best in class | Yes |
| **Cartesia** | Per-use | Excellent | Yes |

The adapter in
[`packages/providers/src/local/xtts-voice.ts`](../../packages/providers/src/local/xtts-voice.ts)
implements the canonical `synthesize(text, voiceId, language)` interface,
so swapping engines is a one-line change in `bootstrap.ts`.

## Reset / cleanup

```bash
docker compose down              # remove only the container
rm -rf xtts_models/*             # wipe model cache (~2 GB recovered)
rm -rf speakers/*                # wipe voice samples
```
