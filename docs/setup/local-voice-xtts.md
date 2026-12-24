# Local voice generation (XTTS-v2)

Coqui XTTS-v2 ships sandboxed in Docker as the local voice provider.
It does **zero-shot voice cloning**: upload a 10-30 second WAV sample of
a target speaker, and synthesize unlimited new lines with that voice.
Adapter:
[`packages/providers/src/local/xtts-voice.ts`](../../packages/providers/src/local/xtts-voice.ts).
Wrapper image:
[`daswer123/xtts-api-server`](https://github.com/daswer123/xtts-api-server).

> **License caveat**: XTTS-v2 model **weights** are released under the
> Coqui Public Model License (CPML 1.0.0) which restricts commercial
> use. The wrapper code itself is MPL-2.0 (permissive). For commercial
> deployment, swap the adapter for Piper (free, MPL) or ElevenLabs
> (paid, commercial license). Section "Path to scale" below covers the
> swap.

## Quickstart

### 1. Start the container

```bash
cd infra/xtts
./scripts/start.sh
```

First run takes 5-10 min (downloads ~2 GB of model weights). Subsequent
starts: ~30 s. When ready: `[start] XTTS ready: http://127.0.0.1:8020`.

### 2. Activate in the suite

In the project root `.env`:

```bash
LOCAL_VOICE_PROVIDER_ENABLED=true
XTTS_BASE_URL=http://localhost:8020
XTTS_DEFAULT_LANGUAGE=es                    # or 'en', 'fr', 'pt', etc.
XTTS_TIMEOUT_MS=60000                       # default; increase for very long lines
VOICE_DEFAULT_VENDOR=local-xtts             # makes XTTS the primary; mock as fallback
```

Restart the suite (`Ctrl+C` in `npm run dev:all`, then start again). The
runtime registers `LocalXTTSVoiceProvider` and routes voice synthesis
through it.

### 3. Register a voice clone for a persona

The voice profile lives in the same persistence as the visual identity.
Use the API endpoint `voice-profile-from-path` (mirrors
`visual-identity-from-paths`):

```bash
T="Authorization: Bearer $(./scripts/api-key.sh)"
PID=p_xxxxxxxxxxxx     # your persona id

curl -X POST -H "$T" -H 'content-type: application/json' \
  http://localhost:3000/api/v1/personas/$PID/voice-profile-from-path \
  -d '{
    "path": "/abs/path/to/mara_voice_sample.wav",
    "language": "es",
    "settings": {"speed": 1.0}
  }'
```

What happens under the hood:

1. The route reads the WAV from disk.
2. Validates magic bytes (RIFF…WAVE — refuses MP3 / M4A; convert first).
3. Calls `voiceProvider.cloneVoice({samplePaths, label: persona.handle})`.
4. The XTTS adapter sanitizes the persona handle into a safe speaker
   name and POSTs the WAV to `/upload_speaker` (multipart).
5. XTTS stores the WAV in `infra/xtts/speakers/<handle>.wav` (bind mount).
6. The suite upserts a `VoiceProfile` row with vendor=`local-xtts`,
   `vendorVoiceId=<handle>`, language and tuning settings.

After this, every voice job for that persona automatically uses the
cloned voice. No further configuration.

### 4. Verify

```bash
curl -s -H "$T" http://localhost:3000/api/v1/personas/$PID/voice-profile | jq
# → returns the VoiceProfile row

# Optional: check XTTS sees the speaker
curl -s http://localhost:8020/speakers
# → list including your persona handle
```

## Voice sample quality matters

| Recipe | Effect |
|---|---|
| 10-30 s of clean podcast-style audio | Best results — XTTS produces near-source-quality clones |
| Music or speech mixed underneath | Severely degrades the clone |
| Background noise / room reverb | Noticeable artifacts in synth output |
| Multiple speakers in the sample | Clone becomes a mix of both — unusable |
| Compressed audio (low-bitrate MP3 reconverted) | Synth sounds metallic |

The sample is processed once at clone time — there's no "training". The
quality of your synth output is bounded by the quality of the sample.

### Preparing a sample from arbitrary audio

```bash
# Convert MP3 / M4A / OGG → WAV at the canonical format XTTS prefers:
ffmpeg -i raw.mp3 -ar 22050 -ac 1 mara.wav

# Trim silence + a clean 15-second clip (start at 0:30, length 15 s):
ffmpeg -ss 30 -t 15 -i full_recording.wav -ar 22050 -ac 1 mara.wav
```

## Languages supported

XTTS-v2 supports 17 languages: `en`, `es`, `fr`, `de`, `it`, `pt`, `pl`,
`tr`, `ru`, `nl`, `cs`, `ar`, `zh-cn`, `ja`, `hu`, `ko`, `hi`. The
language is set per-synthesize call (defaults to the persona's voice
profile `settings.language`, which itself defaults to
`XTTS_DEFAULT_LANGUAGE`).

A single voice clone can synthesize in any of the 17 languages — the
clone captures speaker timbre/pitch, not the source language. Useful
for generating multilingual content from one persona's voice.

## Day-to-day operations

| Command | What it does |
|---|---|
| `cd infra/xtts && ./scripts/start.sh` | Start container (idempotent) |
| `cd infra/xtts && ./scripts/stop.sh` | Stop, keep speakers + model cache |
| `cd infra/xtts && ./scripts/logs.sh` | Tail logs |
| `cd infra/xtts && ./scripts/upload-voice.sh <name> <wav>` | Manual voice upload (skips API) |
| `curl http://127.0.0.1:8020/speakers` | List registered voices |
| `curl http://127.0.0.1:8020/docs` | OpenAPI docs (Swagger UI) |

To wipe everything:

```bash
cd infra/xtts
docker compose down
rm -rf xtts_models/* speakers/* output/*
```

## Performance characteristics

**Default setup: CPU.** The container runs XTTS on the CPU and without
DeepSpeed. In one test, 40 seconds of narration took about 4.5 minutes,
split in three pieces; the slowest piece took 143 s. That is longer than
the default `XTTS_TIMEOUT_MS` (60 s), which is why the root README sets
`XTTS_TIMEOUT_MS=300000`.

**On the GPU.** These figures were taken on an RTX 4060 Laptop (8 GB),
with XTTS on the GPU and DeepSpeed enabled:

- **First call after container boot**: ~10 s (model warmup).
- **Subsequent synthesize**: ~0.3-0.5x realtime. A 30-second line takes
  10-15 s.
- **VRAM usage**: ~3-4 GB. Coexists with SDXL+InstantID if you stagger
  calls; concurrent calls will OOM.

To move XTTS to the GPU, see
[CPU or GPU](../../infra/xtts/README.md#cpu-or-gpu). DeepSpeed is not
installed by default; the comments in
[`infra/xtts/Dockerfile`](../../infra/xtts/Dockerfile) explain how to
enable it.

## Troubleshooting

**`XTTS rejected synthesize (422)` / `404`** — the `voiceId` doesn't
match a registered speaker. Two common causes:
- Voice profile vendorVoiceId doesn't match the WAV filename in
  `infra/xtts/speakers/`. Check `curl http://127.0.0.1:8020/speakers`.
- You wiped `infra/xtts/speakers/` but the VoiceProfile row in Postgres
  still exists. Either re-upload the voice or recreate the profile.

**Synth call hangs > 60 s** — the line is genuinely long, or first call
after container boot. Bump `XTTS_TIMEOUT_MS=120000` in `.env`.

**`OSError: Cannot read SoundFile` during clone** — the uploaded WAV is
malformed. Re-encode with the ffmpeg recipe above.

**Speakers not visible after a re-upload** — XTTS caches the speaker
list. Restart the container: `cd infra/xtts && docker compose restart`.

**OOM on first synthesize** — ComfyUI is also loaded. Run `docker
compose stop` on `infra/comfyui` to free VRAM, then retry. The right
fix is to stagger image and voice generation, or upgrade VRAM.

## Path to scale (cloud / commercial)

Drop-in adapter swaps via the vendor-abstraction layer. Choose one:

| Engine | License | Quality | Voice cloning | Notes |
|---|---|---|---|---|
| **XTTS-v2** (this) | CPML (non-commercial) | Very good | Yes (zero-shot) | Local; current setup |
| **Piper** | MPL-2.0 (commercial OK) | Good | No (pre-trained voices) | Pick a fixed voice per persona; no cloning |
| **F5-TTS** | MIT (commercial OK) | Very good | Yes (zero-shot) | Newer, faster than XTTS, similar quality |
| **ElevenLabs** | Commercial | Best in class | Yes | $5-22/mo, ~$0.18/1k chars |
| **Cartesia** | Commercial | Excellent, low latency | Yes | $0.07/1k chars; great for live use cases |
| **PlayHT** | Commercial | Very good | Yes | Older API, cheaper than ElevenLabs |

The adapter contract is small:

```typescript
synthesize(input: VoiceSynthesizeInput): Promise<VoiceSynthesizeOutput>;
cloneVoice(input: VoiceCloneInput): Promise<VoiceCloneOutput>;
```

To swap, write a new adapter under
`packages/providers/src/<vendor>/<vendor>-voice.ts` implementing
`VoiceProvider`, register it in
[`packages/runtime/src/bootstrap.ts`](../../packages/runtime/src/bootstrap.ts),
and route to it via `VOICE_DEFAULT_VENDOR=<your-vendor>`. The persona's
existing `VoiceProfile` row stores the `vendorVoiceId` — re-clone the
voice on the new vendor and update the profile via the same API endpoint.
