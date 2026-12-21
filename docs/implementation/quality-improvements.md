# Quality Improvements — Implementation Plan

> Plan to lift the current MVP output ("series of stills + voice + plain
> captions") to YouTube-ready production quality, **without** renting a GPU,
> training a LoRA, or paying for ElevenLabs. Everything is local, English-only.
>
> Status: planning. Spec only — no code yet.

---

## What this plan covers (and what it doesn't)

✅ Included:

| # | Feature | Effort | Impact |
|---|---|---|---|
| 1 | **Ken Burns motion** (zoom/pan per shot via ffmpeg `zoompan`) | ½ day | High |
| 2 | **Cross-fade transitions** (xfade between shots, replacing plain `concat`) | 2 hours | High |
| 3 | **TikTok-style captions** (whisper.cpp + ASS karaoke highlighting) | 2 days | Very high |
| 4 | **Background music track** (local stock library + mood-tagged selection) | 1 day | High |
| 5 | **LLM-elaborated image prompts** (Ollama enriches the operator's basic prompt before SDXL) | 1 day | High |
| 6 | **Img2img refinement pass** (second SDXL pass, denoise 0.3, cleans artifacts) | 1 day | Medium |
| 7 | **Voice post-process** (loudnorm + compressor + soft EQ via ffmpeg) | 2 hours | Medium |

❌ Explicitly excluded (per operator decision):

- Persona LoRA training (no on-camera characters for now, B-roll only)
- Flux model swap (waiting until rented GPU)
- ElevenLabs voice (cost vs. value not justified at current volume)
- Qwen 2.5 multilingual LLM (all content is English; Llama 3.2 is fine)

---

## Order of implementation

Sprints are independent — each one is shippable on its own. Recommended order
follows highest impact / lowest dependency:

1. **Sprint A — Motion**: Ken Burns + cross-fade. Both touch only the composite
   worker + ffmpeg adapter. No new infra. (½ day)
2. **Sprint B — Music**: Stock library + mood matching + ffmpeg mix. New
   `music` capability, no external service. (1 day)
3. **Sprint C — Visual prompt elaboration**: New Ollama call before SDXL.
   Reuses existing LLM provider. (1 day)
4. **Sprint D — TikTok captions**: New `infra/whisper/` container + new ASS
   karaoke renderer in subtitle worker. Biggest sprint. (2 days)
5. **Sprint E — Voice post-process**: ffmpeg pipeline added to voice worker. (2 hours)
6. **Sprint F — Img2img refinement**: New ComfyUI workflow + extension to image worker. (1 day)

Total: **~6 working days** for a single dev.

---

# Sprint A — Motion (Ken Burns + cross-fade)

## Schema changes

`packages/domain/src/content/index.ts` — extend `Shot`:

```ts
export interface Shot {
  order: number;
  imagePrompt: string;
  durationSec: number;
  transitionIn?: 'cut' | 'fade';   // existing — finally implemented
  dialogText?: string;              // existing
  /** Subtle camera move applied to the still image during display.
   *  - 'static':    no motion (default for backward compat).
   *  - 'zoom-in':   slow zoom in toward the center, ~3-5% over duration.
   *  - 'zoom-out':  slow zoom out, starts framed tight, widens.
   *  - 'pan-left':  starts framed right, drifts left.
   *  - 'pan-right': starts framed left, drifts right.
   *  Implemented via ffmpeg `zoompan` filter applied per-shot before
   *  the concat/xfade chain. Free; no AI cost. */
  motion?: 'static' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
}
```

`packages/contracts/src/scripts.ts` — mirror in `shotSchema`:

```ts
motion: z.enum(['static', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right']).optional(),
```

## Code changes

`packages/providers/src/local/ffmpeg-editing.ts` — `buildMultiClipArgs`:

1. **Per-clip pre-processing**: each input image now passes through a
   `[i:v]zoompan=z=...:d=<frames>:s=<W>x<H>:fps=30,setsar=1[viN]` segment
   *before* concat. Replace the current scale-only filter.

2. **Cross-fade chain**: when *any* clip has `transitionIn: 'fade'`, replace
   the `concat=n=N` filter with a chained xfade:
   ```
   [vi0][vi1]xfade=transition=fade:duration=0.5:offset=<dur0-0.5>[v01]
   [v01][vi2]xfade=transition=fade:duration=0.5:offset=<dur0+dur1-1.0>[v012]
   ...
   ```
   Each subsequent xfade's `offset` accumulates the previous clip's duration
   minus the cumulative fade overlap. The first 0.5 s of each subsequent
   clip blends into the previous; the LAST clip extends naturally.
   When all transitions are `cut`, fall back to the existing `concat` filter
   (faster, simpler).

3. **Composite worker**: `Shot.motion` and `Shot.transitionIn` are read from
   the script and passed into the timeline clips' metadata. The editing
   adapter reads them off the clip objects.

   Need a small extension to `Timeline.clips`:
   ```ts
   export interface TimelineClip {
     // ...existing
     motion?: 'static' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
     transitionIn?: 'cut' | 'fade';
   }
   ```

## ffmpeg recipes

Zoom-in (1.0 → 1.05 over the clip duration, target 1920×1080):
```
[0:v]zoompan=z='min(zoom+0.0008,1.05)':d=<frames>:s=1920x1080:fps=30,setsar=1[vi0]
```

Pan-left (start at right edge, drift to center):
```
[0:v]zoompan=z='1.1':x='if(lte(on,1),iw*0.1,x-iw*0.001)':y='ih*0.05':d=<frames>:s=1920x1080:fps=30,setsar=1[vi0]
```

(Exact x/y formulas need calibration — sketch them, verify visually, lock in.)

## How to verify

1. Generate a long-form with motion `["zoom-in", "static", "pan-left", "zoom-out", ...]`.
2. Watch the output: each shot should have its declared motion. No jumps at cuts.
3. Re-generate same spec with `transitionIn: "fade"` on every shot — outputs
   should have visible 0.5 s blends, no flicker.
4. Re-generate without `motion` field — should match current output (backward compat).

## Tests

- Unit: `buildMultiClipArgs` with a fixture timeline of 3 clips, mixed motion
  and transitions; assert the generated ffmpeg argv contains `zoompan` per
  clip and `xfade` for the fades.

---

# Sprint B — Background music

## Schema changes

`packages/domain/src/content/index.ts`:

```ts
export interface ScriptStructure {
  // ...existing
  /** Hint for the music provider to pick a track from the local
   *  library. Free-form text; matched by tag overlap (best fuzzy
   *  match wins). E.g. "calm acoustic latin guitar", "modern
   *  electronic upbeat tech", "dramatic cinematic strings". */
  musicMood?: string;          // existing field, now actually used
  /** Volume of background music relative to voice (0.0 - 1.0).
   *  Default 0.15 — quiet enough not to compete with narration. */
  musicVolume?: number;
}
```

## New capability: `music`

`packages/providers/src/capabilities/music.ts` (new):

```ts
export interface PickMusicInput {
  mood: string;
  desiredDurationSec: number;
  context: CallContext;
}

export interface PickMusicOutput {
  /** Filesystem path of the chosen track on disk. The composite
   *  worker reads it and mixes it under the voice. */
  trackPath: string;
  trackTitle: string;          // for crediting / metadata
  trackLicense: string;        // 'CC0' | 'CC-BY' | 'royalty-free' | etc.
  durationSec: number;
}

export interface MusicProvider extends Adapter {
  readonly capability: 'music';
  pickTrack(input: PickMusicInput): Promise<ProviderResult<PickMusicOutput>>;
}
```

## New provider: `LocalMusicLibraryProvider`

`packages/providers/src/local/local-music-library.ts` (new):

- Reads from a directory configured via `MUSIC_LIBRARY_DIR` env var.
- Each track file is `<slug>.mp3` (or wav/m4a) with a sidecar
  `<slug>.json` containing `{title, license, tags: string[], durationSec}`.
- `pickTrack(mood)`: tokenize mood, find tracks with the highest
  Jaccard similarity of tags against tokens. Tie-break by closest
  duration. Loop track if shorter than `desiredDurationSec`.

Stock library structure example (`infra/music/library/`):

```
infra/music/library/
├── README.md                   # lists where each track came from + license
├── upbeat-tech-01.mp3
├── upbeat-tech-01.json         # {"title":"...", "tags":["upbeat","electronic","tech","driving"], ...}
├── calm-acoustic-01.mp3
├── calm-acoustic-01.json
├── dramatic-cinematic-01.mp3
└── dramatic-cinematic-01.json
```

Sources for free tracks (drop into the library):

- **Pixabay Music** (CC0, no attribution): https://pixabay.com/music/
- **YouTube Audio Library** (royalty-free): https://www.youtube.com/audiolibrary
- **Free Music Archive** (mixed CC licenses): https://freemusicarchive.org/
- **Bensound** (free with attribution): https://www.bensound.com/

## Code changes

1. **Composite worker**: after building the multi-clip timeline, call the
   `music` provider with `script.structure.musicMood` and the audio's
   `durationMs`. Get the track path. Add it as a second `audioTrack` to
   the timeline with `volume: script.structure.musicVolume ?? 0.15`.

2. **ffmpeg-editing adapter**: `buildMultiClipArgs` already accepts
   `audioTracks`. Need to extend so two tracks get mixed via `amix`:
   ```
   [voice][music]amix=inputs=2:duration=first:weights='1 0.15'[aout]
   ```
   The `weights` come from each track's `volume` field.

## Bootstrap registration

`packages/runtime/src/bootstrap.ts`:

```ts
if (config.MUSIC_LIBRARY_DIR) {
  registry.register(new LocalMusicLibraryProvider({
    libraryDir: config.MUSIC_LIBRARY_DIR,
    logger,
  }));
}
```

Plus routing entry:
```ts
music: {
  default: config.MUSIC_DEFAULT_VENDOR,
  fallback: dedupe([
    config.MUSIC_LIBRARY_DIR ? 'local-music-library' : 'mock',
  ]),
},
```

## Env vars

```bash
MUSIC_LIBRARY_DIR=/absolute/path/to/studio-media-factory/infra/music/library
MUSIC_DEFAULT_VENDOR=local-music-library
```

## How to verify

1. Drop 3-5 sample tracks with sidecar JSON into the library.
2. Run a video with `musicMood: "upbeat electronic"` — output should
   have music under the voice at 15% volume, voice clear.
3. Run with no `musicMood` — output should still work, no music.
4. Run with `musicVolume: 0.3` — track should be louder.

---

# Sprint C — LLM-elaborated image prompts

## The problem

Today the operator writes `imagePrompt: "code editor showing Rust"` in the
spec. SDXL gets that verbatim. Result: generic. A good SDXL prompt is more
like:

```
code editor screenshot, Rust async function syntax visible, dark vscode
theme with subtle purple syntax highlighting, soft bokeh background,
ambient orange desk lamp light from left, shallow depth of field,
professional tech photography, hyper-detailed, 4k, photorealistic
```

But making the operator write that for every shot is friction. So: keep the
spec's `imagePrompt` short and human-readable, and have an LLM elaborate it
just before SDXL.

## Schema changes

`packages/domain/src/content/index.ts`:

```ts
export interface ScriptStructure {
  // ...existing
  /** When true, the image worker calls the LLM to elaborate each
   *  shot's `imagePrompt` into a full SDXL-ready prompt before
   *  generation. The original short prompt is preserved on the
   *  ImageAsset metadata for review. Default false (use prompts
   *  as-is, backward compat). */
  elaborateImagePrompts?: boolean;
}
```

## New prompt template

`packages/prompts/src/seed.ts`:

```ts
{
  name: 'images.elaborate',
  category: 'images',
  description:
    'Take an operator-written short image prompt and expand it into a rich SDXL prompt with lighting, framing, mood, style.',
  systemPrompt:
    'You are an expert at writing prompts for SDXL (Stable Diffusion XL) image generation, specifically for tech YouTube B-roll content. ' +
    'Given a short scene description, you produce a single comma-separated SDXL prompt that includes: ' +
    'subject + composition + lighting + mood + style + technical-quality tags. ' +
    'Output ONLY the prompt as a single line, no explanation, no markdown, no quotes. ' +
    'NEVER add a person to the prompt unless the input explicitly mentions one. ' +
    'Always include "professional photography" or "modern infographic style" or "minimalist illustration" depending on what fits. ' +
    'Always end with technical quality tags: "hyper-detailed, 4k, sharp focus". ' +
    'Keep total length under 250 characters.',
  userTemplate:
    'Scene: {{scene}}\n' +
    'Aspect ratio: {{aspect}}\n' +
    'Style preference: {{stylePreference}}\n\n' +
    'Output the SDXL prompt now.',
  variableSchema: {
    type: 'object',
    properties: {
      scene: { type: 'string' },
      aspect: { type: 'string' },
      stylePreference: { type: 'string' },
    },
    required: ['scene', 'aspect'],
  },
},
```

### Example invocation + output

**Input** (operator-written):
```
code editor showing Rust async function
```

**Elaborated output** (Ollama llama3.2:3b):
```
code editor screenshot displaying Rust async function syntax, vscode dark
theme, purple syntax highlighting, soft warm desk lamp from left, blurred
bookshelf in background, shallow depth of field, professional photography,
hyper-detailed, 4k, sharp focus
```

That's what SDXL receives. Same composition every time, but with cinematic
lighting/style additions the operator doesn't have to write.

## Code changes

`services/worker/src/workers/image.ts`:

In the multi-shot loop, when `script.structure.elaborateImagePrompts === true`:
1. For each shot, call `rt.router.call('llm', generateText)` with the rendered
   `images.elaborate` template.
2. Use the elaborated prompt for SDXL generation.
3. Stamp the original prompt onto `metadata.originalPrompt` so reviewers can
   see what the operator wrote vs what SDXL actually saw.

Order of operations (with framing prelude):
1. Operator writes: `"code editor showing Rust"`
2. LLM elaborates to: `"code editor screenshot, vscode dark theme, ..."`
3. If `useIdentity=true`, prepend `FRAMING_PRELUDE` (portrait constraints).
   If `useIdentity=false`, use elaborated prompt as-is.
4. SDXL generates.

## Performance

Each elaboration is a small Ollama call (~1-2 s on Llama 3.2 3B CPU).
For 10 shots, that's 10-20 s extra per video. Acceptable.

## How to verify

1. Run a video with `elaborateImagePrompts: false` (default) — same output
   as today.
2. Run the same spec with `elaborateImagePrompts: true` — same composition
   but more cinematic lighting / detail. Operator's `imagePrompt` is
   preserved on `ImageAsset.metadata.originalPrompt`.

---

# Sprint D — TikTok-style captions

## The problem

Current captions are SRT timing estimated from script word count, rendered
by libass with white-text-black-outline at the bottom. Functional but
indistinguishable from auto-generated YouTube subtitles. TikTok / Reels /
Shorts viral videos use:

- Word-by-word reveal
- Current word **highlighted in color** (yellow / cyan / brand color)
- Larger font, centered (not bottom)
- Often with a slight pop animation per word

To do this properly, we need **real word-level timing** (not estimated from
text length). That means STT on the actual audio.

## New infra: `infra/whisper/`

Container running `whisper.cpp` with a thin FastAPI HTTP wrapper:

```
infra/whisper/
├── Dockerfile             # whisper.cpp build + python FastAPI
├── docker-compose.yml     # binds 127.0.0.1:8022:8022, CPU mode
├── server.py              # POST /transcribe (multipart audio) -> {words: [{w, start, end}]}
├── models/                # bind mount; ggml-medium.en.bin (~1.5 GB)
└── scripts/{start,stop,logs,test}.sh
```

`whisper.cpp` benefits over OpenAI Whisper API:
- Local, free, no rate limits
- Outputs word-level timestamps natively (`--word-thold` / `--max-len 1`)
- ~30-90 s for 3 min of English audio on 8-core CPU (medium.en model)

Model choice: **ggml-medium.en.bin** (~1.5 GB). English-only, faster than
multilingual, sufficient quality.

## New provider

`packages/providers/src/local/whisper-subtitle.ts`:

Implements the existing `SubtitleProvider` contract:
- `transcribe(audioPath)`: HTTP POST to `/transcribe` → returns
  `{cues: TranscriptCue[]}` where each cue is one WORD with start/end.
- `renderSubtitles(videoPath, cues)`: writes ASS karaoke file, calls
  ffmpeg burn-in, returns paths.

Existing `LocalFfmpegSubtitleProvider` stays for the script-text-timing
path (cheap, no STT). New whisper provider becomes the alternative.

## ASS karaoke format

ASS (Advanced SubStation Alpha) supports `\k<centiseconds>` tags for karaoke
timing. Each "word group" gets shown together, with the active word
highlighted via color override.

Example ASS line for a 3-word group "Rust is fast" with timing
{Rust: 0-0.4s, is: 0.4-0.6s, fast: 0.6-1.2s}:

```
Dialogue: 0,0:00:00.00,0:00:01.20,Default,,0,0,0,,{\k40}Rust {\k20}is {\k60}fast
```

With a karaoke style block:

```
Style: Default,Inter,72,&HFFFFFF,&H00FFFF00,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,4,0,5,40,40,40,1
Style: Active,Inter,72,&H00FFFF00,&H00FFFF00,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,4,0,5,40,40,40,1
```

`Alignment=5` is middle-center. Color `&H00FFFF00` = yellow (BGR format).
Active style colors the highlighted word yellow; default style is white.

## Schema changes

`packages/domain/src/content/index.ts`:

```ts
export interface ScriptStructure {
  // ...existing
  /** Caption rendering style.
   *  - 'classic':       white-text-black-outline at bottom (default).
   *                     Uses script-text timing, no STT.
   *  - 'tiktok-yellow': word-by-word reveal, active word highlighted yellow,
   *                     centered, large font. Requires whisper provider.
   *  - 'tiktok-cyan':   same but cyan accent.
   *  - 'none':          skip subtitle stage entirely. */
  captionStyle?: 'classic' | 'tiktok-yellow' | 'tiktok-cyan' | 'none';
}
```

## Code changes

1. **Subtitle worker**: branch on `script.structure.captionStyle`.
   - `classic` (default): existing `LocalFfmpegSubtitleProvider`.
   - `tiktok-*`: route to `local-whisper-subtitle`.
   - `none`: skip the stage entirely (composite is the final asset).

2. **Whisper provider**: implement `transcribe()` (HTTP to whisper container),
   `renderSubtitles()` (writes ASS karaoke, runs ffmpeg).

3. **Composite worker**: when `captionStyle === 'none'`, do NOT enqueue
   subtitle. The composite mp4 IS the deliverable.

## Env vars

```bash
WHISPER_BASE_URL=http://localhost:8022
WHISPER_MODEL=ggml-medium.en.bin
WHISPER_OUTPUT_DIR=infra/whisper/output
LOCAL_WHISPER_PROVIDER_ENABLED=true
```

## How to verify

1. Drop `ggml-medium.en.bin` into `infra/whisper/models/`.
2. `cd infra/whisper && ./scripts/start.sh` — container ready.
3. Smoke test: `curl -F "audio=@test.wav" http://localhost:8022/transcribe | jq`
   should return word-level timestamps.
4. Run video with `captionStyle: "tiktok-yellow"` — output should have
   word-by-word yellow highlight, centered, large.
5. Run video with `captionStyle: "classic"` — output should be the same as
   today's (regression check).

---

# Sprint E — Voice post-process

## The problem

XTTS produces raw, un-mastered audio. It's coherent but quiet, with
inconsistent dynamics across sentences. A 5-second normalize+compress+EQ
pass via ffmpeg makes it sound "broadcast" — like a real podcast / YouTube
narrator.

## Code changes

`services/worker/src/workers/voice.ts` — after `result.data.storagePath`
materialization, before persisting:

```ts
const rawWav = await materializeAssetBody(result.data.storagePath);
const tmpRaw = await writeTempFile(rawWav, '.wav');
const tmpProcessed = `${tmpRaw}-proc.wav`;

await runFfmpeg([
  '-y',
  '-i', tmpRaw,
  // 1. Loudness normalization to broadcast standard (-16 LUFS)
  // 2. Soft compressor: tame peaks above -12 dB at 3:1 ratio
  // 3. Gentle high-shelf at 8 kHz +2 dB for "presence"
  '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,acompressor=threshold=-18dB:ratio=3:attack=5:release=50,equalizer=f=8000:width_type=h:width=2000:g=2',
  '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le',
  tmpProcessed,
]);

const processedBytes = await readFile(tmpProcessed);
// ... continue with `processedBytes` instead of `body`
```

## Env vars

Optional toggle (default on):

```bash
VOICE_POSTPROCESS_ENABLED=true
```

## How to verify

1. A/B: same script, one with postprocess on, one off. Listen to both.
2. Measure LUFS with `ffmpeg -i out.wav -af loudnorm=print_format=summary -f null -` —
   processed should be ~-16 LUFS (broadcast standard).

---

# Sprint F — Img2img refinement pass

## The problem

SDXL first-pass images often have artifacts: weird hands, blurry edges, soft
detail. A second pass (img2img with denoise 0.3) using the same prompt
cleans these up dramatically. ComfyUI supports this natively — we add a
second workflow.

## Schema changes

`packages/domain/src/content/index.ts`:

```ts
export interface ScriptStructure {
  // ...existing
  /** When true, every generated image goes through a second SDXL
   *  pass with denoise 0.3 to clean artifacts. ~50% more GPU time
   *  per shot (~110 s vs 75 s on local 8GB), but visibly higher
   *  quality. Default false. */
  refineImages?: boolean;
}
```

## ComfyUI workflow

New JSON workflow in `packages/providers/src/local/comfyui-workflows/refine-img2img.json`:

```jsonc
{
  // KSampler in img2img mode:
  "10": {
    "class_type": "KSampler",
    "inputs": {
      "denoise": 0.3,            // low denoise = preserve composition
      "steps": 20,
      "cfg": 6.0,
      "sampler_name": "dpmpp_2m",
      "scheduler": "karras",
      "model": ["MODEL", 0],
      "positive": ["POSITIVE", 0],
      "negative": ["NEGATIVE", 0],
      "latent_image": ["VAE_ENCODE", 0]
    }
  },
  "11": { "class_type": "VAEEncode", "inputs": { "pixels": ["FIRST_PASS_IMAGE", 0], ... } },
  // ...standard SDXL save
}
```

## Code changes

`packages/providers/src/local/comfyui-image.ts`:

After the first pass returns the image, if the script has
`refineImages: true`, immediately submit the refine workflow with the
first-pass image as input. Return the refined image.

`services/worker/src/workers/image.ts`: read `script.structure.refineImages`
and pass to `generateAndPersist` → adapter.

## How to verify

1. Run same spec twice, with and without `refineImages: true`.
2. Compare image quality side-by-side — refined version should have
   sharper details, less artifact, better hands/text.
3. Confirm generation time roughly doubles per shot.

---

# Cross-cutting: configuration summary

After all 6 sprints, an example **full-quality spec** looks like:

```jsonc
{
  "personaHandle": "narrator-en",
  "durationTargetSec": 90,
  "ideaTitle": "Why Rust is taking over backend",
  "ideaSummary": "...",
  "ideaThemes": ["rust", "backend", "tech"],
  "structure": {
    "hook": "In 2026 every serious backend engineer is at least curious about Rust.",
    "beats": ["...", "...", "..."],
    "cta": "Subscribe if you want more deep tech analysis.",

    "aspect": "16:9",
    "useIdentity": false,

    // Sprint C — operator writes short prompts, LLM elaborates
    "elaborateImagePrompts": true,

    // Sprint F — refine pass
    "refineImages": true,

    // Sprint D — TikTok captions
    "captionStyle": "tiktok-yellow",

    // Sprint B — background music
    "musicMood": "modern electronic upbeat tech",
    "musicVolume": 0.18,

    "shots": [
      {
        "order": 0,
        "imagePrompt": "minimalist Rust crab logo on dark gradient",  // short — LLM elaborates
        "durationSec": 6,
        "motion": "zoom-in",                                           // Sprint A
        "transitionIn": "cut"
      },
      {
        "order": 1,
        "imagePrompt": "code editor showing Rust ownership syntax",
        "durationSec": 14,
        "motion": "pan-left",
        "transitionIn": "fade"                                         // Sprint A
      },
      // ... more shots
    ]
  }
}
```

Operator writes ~50 lines. Pipeline produces a 90-second YouTube-quality
video with motion, music, broadcast-mastered narration, and tiktok-style
captions. **All locally on existing 8 GB GPU + CPU.**

# Cost summary (one video)

| Resource | Cost |
|---|---|
| LLM (Ollama 3.2:3b, ~10 calls for elaboration + 1 script) | $0 |
| Image gen (SDXL, 8 shots × ~75 s on 8 GB GPU) | $0 (electricity) |
| Img2img refine (8 shots × ~35 s) | $0 |
| Voice (XTTS 90 s) | $0 |
| Voice post-process (ffmpeg, instant) | $0 |
| Music (local library) | $0 |
| Whisper STT (3 min audio, ~30 s on CPU) | $0 |
| Composite + ASS burn (ffmpeg, instant) | $0 |
| **Total per video** | **$0** |

Time per video (current local hardware): ~15-20 min end-to-end for 90 s output,
~25-35 min for 180 s.

---

# Risks / open questions

1. **whisper.cpp quality on noisy audio**: XTTS outputs are clean, so
   whisper accuracy should be 95%+. If word boundaries drift, the karaoke
   timing feels off. Mitigation: validate manually on first run.

2. **Music attribution**: pixabay/youtube tracks are mostly CC0 / royalty-free
   but some require attribution in description. We need the music provider
   to expose `trackTitle + license` so the operator's spec output (or a
   future `description.txt` artifact) can include it.

3. **xfade with mismatched aspect**: if a shot's source image aspect
   doesn't match the timeline (e.g., SDXL outputs square), the
   scale-then-xfade chain may produce black bars. Solution: scale to
   `force_original_aspect_ratio=increase,crop=W:H` (already done in
   the current `concat` path; reuse).

4. **Whisper container model size**: `medium.en.bin` is 1.5 GB. First-time
   download adds ~1 minute to setup. Document clearly.

5. **Ken Burns + img2img refine combined**: img2img preserves composition
   but may shift framing slightly. If shot 0 has zoom-in starting at 1.0
   and shot 1 starts at 1.0, the cut between refined images should still
   be smooth. Validate visually.

---

# Implementation checklist

Use this as a TODO when starting each sprint:

## Sprint A (½ day)
- [ ] Add `motion` to `Shot` (domain + contracts)
- [ ] Extend `TimelineClip` with `motion` + `transitionIn`
- [ ] Implement `zoompan` per clip in ffmpeg-editing adapter
- [ ] Implement xfade chain when any clip has `transitionIn: 'fade'`
- [ ] Composite worker passes shot metadata into clips
- [ ] Test: spec with mixed motion + fades produces correct mp4
- [ ] Update `scripts/specs/example-tech-en.json` to demo motion
- [ ] typecheck + tests + lint

## Sprint B (1 day)
- [ ] Define `MusicProvider` capability
- [ ] Implement `LocalMusicLibraryProvider`
- [ ] Bootstrap registration + routing
- [ ] Extend ffmpeg adapter for two-track audio mix (`amix`)
- [ ] Composite worker calls music provider, adds to timeline
- [ ] Create `infra/music/library/` with 5 sample tracks + sidecar JSONs
- [ ] Document the JSON sidecar format
- [ ] Add `MUSIC_LIBRARY_DIR` + `MUSIC_DEFAULT_VENDOR` to schema + .env.example
- [ ] Test: video with `musicMood` has audible music under voice
- [ ] typecheck + tests + lint

## Sprint C (1 day)
- [ ] Add `elaborateImagePrompts` to ScriptStructure
- [ ] Add `images.elaborate` prompt template to seed
- [ ] Image worker calls LLM per shot when flag is set
- [ ] Stamp `originalPrompt` on asset metadata
- [ ] Test: spec with flag produces visibly better images
- [ ] typecheck + tests + lint

## Sprint D (2 days)
- [ ] Build `infra/whisper/` Dockerfile + server.py + scripts
- [ ] Auto-download `ggml-medium.en.bin` in start.sh
- [ ] Implement `LocalWhisperSubtitleProvider`
- [ ] Build ASS karaoke renderer
- [ ] Add `captionStyle` to ScriptStructure
- [ ] Subtitle worker branches on captionStyle
- [ ] Composite skips enqueueing subtitle when `captionStyle === 'none'`
- [ ] Test: video with `tiktok-yellow` has word-by-word reveal
- [ ] Document whisper container in `docs/setup/local-stt-whisper.md`
- [ ] typecheck + tests + lint

## Sprint E (2 hours)
- [ ] Add `VOICE_POSTPROCESS_ENABLED` to config schema
- [ ] Voice worker runs ffmpeg post-process when enabled
- [ ] Add small `_audio-postprocess.ts` helper
- [ ] Test: A/B with flag on/off
- [ ] typecheck + tests + lint

## Sprint F (1 day)
- [ ] Add `refineImages` to ScriptStructure
- [ ] Author `refine-img2img.json` ComfyUI workflow
- [ ] ComfyUI adapter submits second pass when flag is set
- [ ] Test: same shot side-by-side refined vs not
- [ ] typecheck + tests + lint
