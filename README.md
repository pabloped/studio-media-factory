# Studio Media Factory

[![CI](https://github.com/pabloped/studio-media-factory/actions/workflows/ci.yml/badge.svg)](https://github.com/pabloped/studio-media-factory/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

**An open-source AI platform for image generation, digital personas, voice cloning and automated video production.** Create characters, generate images of any subject, and turn scripts into narrated videos. You choose the models, the look, the script and the voice, and everything runs on your own computer.

| | What it does |
| --- | --- |
| **Personas and characters** | Generate photorealistic portraits, keep one as a reference, and reuse that face and a cloned voice across scenes and videos. |
| **Image generation** | Generate standalone images of any subject your model can draw: landscapes, products, architecture, animals, illustrations, fictional worlds. |
| **Script to video** | Turn a topic or a script into an MP4 with images, narration, music and captions. |

Three examples:

- **A character.** Invent a travel photographer. Generate her portrait in a studio, then in a market, then on a mountain trail at sunrise. Give her a voice and let her narrate her own videos.
- **A presentation.** Write five points about how solar panels work. Get a landscape video with one illustration per point, a narrator and captions, and no character on screen.
- **A trip.** Describe three days in Patagonia. Get a one-minute vertical video with a shot for each place, slow pans, music and word-by-word captions.

> **Project status** · Image generation is the most used part. Video assembly has been tested with sample images and audio. A full run from topic to MP4 with all local models still needs verification. Videos are animated stills; generated footage is on the roadmap.

[Setup](#setup) · [Images and characters](#images-and-characters) · [Run a video](#run-a-video) · [Architecture](#architecture) · [Known limits](#known-limits) · [Model licenses](#model-licenses)

<!-- GALLERY 1 — One character, many worlds. Remove this line and the closing one below once the file exists in docs/assets/
<p align="center">
  <img src="docs/assets/character-worlds.jpg" alt="The same invented character in four scenes: studio, market, mountain trail and café" width="100%">
</p>
<p align="center"><em>One character, many worlds. One invented person in four scenes, generated locally with this project.</em></p>
END GALLERY 1 -->

## What can you create?

What comes out depends on the model, the LoRA, the prompts and the settings you choose. These are uses of the same features, not separate modes.

- **People and characters:** invented people, a recurring character, portraits and photography.
- **Places and things:** landscapes, architecture and interiors, product and advertising concepts, animals.
- **Styles:** fantasy, science fiction, illustration, comics.
- **Videos:** social media clips, narrated and illustrated stories, documentaries, educational content, business presentations, promotional pieces.

### One pipeline, different stories

| Story | How the options combine |
| --- | --- |
| Travel reel | The character on screen, vertical, word-by-word captions, upbeat music |
| Historical documentary | Voice over period-style images, landscape, slow pans and fades, classic captions |
| Illustrated children's story | An illustration model or LoRA, voice only, one image per scene |
| Product concept video | Product images in a single visual style, square, no captions |
| Science-fiction visual story | A sci-fi look, several shots, fades, ambient music |

These show how the options combine. They are not presets.

<!-- GALLERY 2 — Beyond portraits. Remove this line and the closing one below once the file exists in docs/assets/
<p align="center">
  <img src="docs/assets/beyond-portraits.jpg" alt="A landscape, a product, a building, an animal and a fantasy environment" width="100%">
</p>
<p align="center"><em>Beyond portraits. Other subjects from the same setup.</em></p>
END GALLERY 2 -->

## Bring your own models

The image model decides what the app can draw and how it looks. You choose it; these are the pieces.

| Piece | What it does | In this app |
| --- | --- | --- |
| Checkpoint | The main image model. It sets the overall look, from photography to illustration. | One SDXL-compatible model at a time. SDXL base is the default; other models are untested here. |
| LoRA | A small add-on that pushes the model toward a style or a character. | One LoRA, applied to every image. Training one is not part of this project. |
| IP-Adapter | Carries the look of reference images into new images. | Used to keep a persona's face, from one or more reference images. |
| InstantID | Reproduces a face from one reference photo. | An alternative to IP-Adapter. Its face models are for non-commercial use. |
| Prompt and negative prompt | What you want in the image, and what you don't. | A prompt for each image; one negative prompt for all. |
| Seed | A number that fixes the random part. | The same seed and settings give the same image again. |
| Refinement passes | Extra steps that add detail. | SDXL refiner, a higher-resolution pass, and a pass that redraws the face. |

These settings apply to standalone images and to videos alike. Reference images help keep a face; how close the result is depends on the model and the scene.

<!-- GALLERY 3 — One prompt, different models. Remove this line and the closing one below once the file exists in docs/assets/
<p align="center">
  <img src="docs/assets/one-prompt-models.jpg" alt="The same prompt and seed with different models or LoRA settings" width="100%">
</p>
<p align="center"><em>One prompt, different models. Same prompt and seed; only the model or the LoRA changes. Models: (name them here).</em></p>
END GALLERY 3 -->

## Features and tools

| Feature | How it works | Tools |
| --- | --- | --- |
| Images | From a description. Choose the format, how many, and a seed. | ComfyUI + SDXL |
| Same character | Reference images saved with a profile called a *persona*. | IP-Adapter or InstantID |
| Voice | Cloned from 10–30 seconds of audio and reused in every video. | XTTS-v2 |
| Script | Written by a local model from a topic, by a chatbot, or by you. | Ollama with `llama3.2:3b` by default, or JSON |
| Video | Pans, zooms, cuts or fades over the images. Vertical (9:16), landscape (16:9) or square (1:1). | FFmpeg |
| Captions | Classic, word by word in yellow, cyan or green, or none. Word-by-word is set up for English. | FFmpeg, plus whisper.cpp for word-by-word |
| Music | Selected by mood from your own tagged tracks. No music is bundled. | Local music library |
| Batches and automation | One image per line of a prompt file, one video per line of a topic file, or the HTTP API. | Shell scripts + HTTP API |
| Lip-sync | **Beta** · Unreliable on CPU. When it fails, the app uses the still image. | Wav2Lip on CPU |

Use invented characters, or people who have agreed to it. See [Intended use](#intended-use).

## Three ways to script a video

All three paths lead to the same **script and shot list**. Choose how much control you want over them.

| Start with | What you provide |
| --- | --- |
| **A topic** | A sentence. Ollama writes the script on your machine. You get one shot by default, or several if you ask for a longer video. |
| **A chatbot** | Give Claude, ChatGPT or Gemini your topic and [this prompt](prompts/spec-generator.copy-paste.md). Save the response as a JSON file. Your topic goes to that service; everything else stays local. |
| **Your own script** | Edit an [example JSON file](scripts/specs/) to specify each line, shot, motion and transition. |

<!-- GALLERY 4 — From script to video. Remove this line and the closing one below once the file exists in docs/assets/
<p align="center">
  <img src="docs/assets/script-to-video.gif" alt="A short script, its generated images and the finished video" width="100%">
</p>
<p align="center"><em>From script to video. A short script, the images made for it, and the assembled video.</em></p>
END GALLERY 4 -->

**Before you start** · You can explore the API with Node.js 22 or later alone. Real images and videos need Docker and an NVIDIA GPU; the project was developed on a laptop with 8 GB of video memory. The models run locally once they are downloaded. Check the [model licenses](#model-licenses) before commercial use, especially XTTS-v2 and InstantID.

---

## Technical guide

### Setup

From the repository root, install dependencies with Node.js 22 or later. If you already have a `.env` file, keep it.

```bash
npm install
test -f .env || cp .env.example .env
```

#### Explore the API without models

```bash
npm run dev:all
```

In a second terminal, check that the API is running.

```bash
curl http://localhost:3000/healthz
```

This mode uses placeholder providers and keeps everything in memory. It runs the whole workflow but produces no real video. Stop the dev server before switching to local models.

#### Configure local models

You also need Docker, an NVIDIA GPU, ffmpeg and jq. With ffmpeg older than 4.3, fades become hard cuts. The first run downloads many gigabytes of models.

**1. Start the services.** Run these from the root of the repository:

```bash
infra/postgres/scripts/start.sh
infra/ollama/scripts/start.sh
infra/comfyui/scripts/start.sh
infra/comfyui/scripts/sync-models.sh
infra/xtts/scripts/start.sh
(cd infra/comfyui && docker compose restart)
```

**2. Set these values in `.env`.** Change the lines that already exist instead of adding them twice:

```bash
SERVICE_NAME=all
DATABASE_URL=postgres://aivg:aivg-dev-password@localhost:5433/aivg
POSTGRES_PASSWORD=aivg-dev-password
LOCAL_ASSET_STORAGE_PATH=/absolute/path/for/your/videos
FFMPEG_PATH=/usr/bin/ffmpeg

LOCAL_LLM_PROVIDER_ENABLED=true
OLLAMA_BASE_URL=http://localhost:11434
LLM_DEFAULT_VENDOR=local-ollama

LOCAL_IMAGE_PROVIDER_ENABLED=true
COMFYUI_BASE_URL=http://localhost:8188
COMFYUI_MODEL=sd_xl_base_1.0.safetensors
COMFYUI_PROFILE=sdxl
IMAGE_DEFAULT_VENDOR=local-comfy

LOCAL_VOICE_PROVIDER_ENABLED=true
XTTS_BASE_URL=http://localhost:8020
VOICE_DEFAULT_VENDOR=local-xtts

EDITING_DEFAULT_VENDOR=local-ffmpeg
SUBTITLE_DEFAULT_VENDOR=local-ffmpeg-subtitle
```

**3. Create the tables and start the app:**

```bash
npm run db:migrate -w @aivg/persistence
npm run dev:all
```

#### Optional features

Each one is off until you set it up.

| Feature | What to do |
| --- | --- |
| Same face in every image | Set the IP-Adapter or InstantID values in `.env`. Without them, the reference photos are ignored. See the [image guide](docs/setup/improving-image-generation-quality.md). |
| Word-by-word captions | Run `infra/whisper/scripts/start.sh`, then set `LOCAL_WHISPER_PROVIDER_ENABLED=true` and `WHISPER_BASE_URL=http://localhost:8022`. The default model is English only. |
| Background music | Add tracks and their tags as described in [infra/music](infra/music/README.md), then set `MUSIC_LIBRARY_DIR` and `MUSIC_DEFAULT_VENDOR=local-music-library`. |
| Even voice loudness | Set `VOICE_POSTPROCESS_ENABLED=true`. |
| Lip-sync (beta) | See [infra/lipsync](infra/lipsync/README.md). |

### Images and characters

You can generate images without making a video.

Every image belongs to a persona, which here is just a named profile. A persona with no reference images adds nothing to the picture, so use one for landscapes, products and other subjects. A persona with reference images puts its face in every image it generates. The model, LoRA and other image settings are shared by images and videos.

**Many images from a file of prompts.** One prompt per line. The script creates the persona if it does not exist.

```bash
./scripts/run-batch.sh prompts.txt 20 mara
```

**One request through the API.** `personaId` comes from `GET /api/v1/personas`.

```bash
curl -X POST http://localhost:3000/api/v1/assets/image \
  -H 'Authorization: Bearer default:admin,operator' \
  -H 'content-type: application/json' \
  -d '{"personaId":"<id>","prompt":"portrait of a travel photographer in a studio, soft light","aspect":"4:5","count":4,"seed":42}'
```

**Keep the same face.** Pick the image you like and save it as the reference of the persona. With IP-Adapter or InstantID set up, later images keep that face.

```bash
curl -X POST http://localhost:3000/api/v1/personas/<id>/visual-identity-from-paths \
  -H 'Authorization: Bearer default:admin,operator' \
  -H 'content-type: application/json' \
  -d '{"paths":["/absolute/path/to/the-image.png"],"roles":["face"]}'
```

#### Image options

| Option | Status | How |
| --- | --- | --- |
| Image from a text description | Available | Prompt in the request |
| Format | Available | `9:16`, `1:1`, `16:9` or `4:5` in the request. Images are generated at sizes SDXL handles well, such as 832×1024 for `4:5` |
| Number of images and seed | Available | `count` from 1 to 8, and `seed`, in the request |
| Another SDXL model | Needs configuration | `COMFYUI_MODEL` and `COMFYUI_PROFILE` (`sdxl`, `premium` or `turbo`) |
| SDXL refiner | Needs configuration | `COMFYUI_REFINER_MODEL` |
| One LoRA | Needs configuration | `COMFYUI_LORA` and `COMFYUI_LORA_STRENGTH`. It applies to every image, not to one persona. Training a LoRA is not part of this project |
| Negative prompt | Needs configuration | `COMFYUI_NEGATIVE_PROMPT`, for every image |
| Same face from reference images | Needs configuration | IP-Adapter uses all the reference images; InstantID uses one |
| Face detail pass | Needs configuration | `COMFYUI_FACEDETAILER_ENABLED`. Requires InstantID |
| Higher resolution pass | Needs configuration | `COMFYUI_HIRESFIX_ENABLED` |
| Check that a face matches its persona | Placeholder | Always passes |
| Your own ComfyUI workflow file | Not supported | The workflow is built in code, in [comfyui-image.ts](packages/providers/src/local/comfyui-image.ts) |

How real a face looks depends on the model you load. The [image guide](docs/setup/improving-image-generation-quality.md) explains each option.

### Run a video

In a second terminal, use the same storage path you set in `.env`. Replace the sample paths with your own files. Only use a face and voice you have permission to use.

**1. Create a reusable persona.**

```bash
export LOCAL_ASSET_STORAGE_PATH=/absolute/path/for/your/videos
LANG_CODE=en ./scripts/create-persona.sh mara "Mara" /path/to/face.jpg /path/to/voice.wav "travel"
```

Set `LANG_CODE` to the recording language, such as `es` for Spanish.

**2. Choose one input.**

```bash
# A topic: one shot, about 30 seconds
./scripts/generate-video.sh "three days hiking in Patagonia" mara

# A topic, as a longer video with several shots (here 180 seconds)
./scripts/generate-longform.sh "the story of the Silk Road" mara 180

# A spec saved from a chatbot
./scripts/run-from-spec.sh my-video.json

# A hand-written example
./scripts/run-from-spec.sh scripts/specs/example-tech-en.json
```

Videos made from a topic show the persona on screen. For a video with no character, use a spec file with `"useIdentity": false`: the persona then only gives the voice, and each image follows its own description. A video always needs a persona with a voice.

Motion, fades, caption style, music and visual style are set in the spec file. [scripts/specs](scripts/specs/README.md) documents every field, and `example-full-quality-en.json` uses all of them.

For a batch, put one topic per line in `topics.txt` and run `./scripts/batch-videos.sh topics.txt mara`.

**3. Find the result.** Each script prints the path of the MP4, under `LOCAL_ASSET_STORAGE_PATH`. Check the narration, the face and the caption timing yourself.

The scripts stop there. The API goes further: each finished video gets a review task (`/api/v1/reviews`), and the publishing step refuses a video whose review is pending or rejected. Publishing writes a package for you to post by hand, in the folder set by `MANUAL_EXPORT_DIR`. These steps run in the automated test with placeholder providers. Analytics is still a placeholder.

There is a guide for each service in [docs/setup](docs/setup/README.md), and every setting is listed in [docs/configuration](docs/configuration/environment-variables.md).

### Containers

Every model runs in its own Docker container, published on `127.0.0.1` only. ComfyUI, XTTS and Postgres also drop all Linux capabilities, and ComfyUI and XTTS run as an unprivileged user.

The application itself runs on your machine with `npm run dev:all`. A container for it is in [infra/app](infra/app/README.md). **It is new and has not been tested yet.**

By default only image generation uses the GPU. The language model and the voice run on the CPU, and ffmpeg uses the NVIDIA video encoder when your build has it.

### Architecture

```mermaid
flowchart LR
    T["Topic"] --> ID["Idea"]
    ID --> SC["Script"]
    SC --> IM["Images"]
    SC --> VO["Voice"]
    IM --> AS["Assembly"]
    VO --> AS
    MU["Optional music"] --> AS
    AS --> CA["Captions"]
    CA --> RV["Review"]
    RV --> EX["Export"]
```

Each step is a job on a queue. A worker picks it up, calls the provider through the router, and saves the result so the next step can use it. With a spec file, the flow starts at the script. Ideas and scripts are approved before the next step; the scripts do this for you.

It is a TypeScript monorepo. `packages/` holds the logic and the adapters, `services/` the API and the workers, and `infra/` one Docker setup per model. [docs/current-state.md](docs/current-state.md) describes it in detail, and the [development log](docs/development-log.md) records each problem and how it was solved.

With `DATABASE_URL` set, personas, scripts, jobs and assets are stored in Postgres. Reviews, schedules and the audit log are kept in memory for now.

#### Provider routing

Each ability, such as images or voice, sits behind an interface. A router decides which provider answers each request, retries when one fails, moves to a fallback, and stops when a spending cap is reached. A circuit breaker skips a provider that keeps failing.

```mermaid
flowchart LR
    W["A step needs an image"] --> B{"Under the spending cap?"}
    B -- no --> X["Stop and report"]
    B -- yes --> P1["First provider"]
    P1 -- fails --> RT["Retry"]
    RT -- still failing --> P2["Fallback provider"]
    P1 -- ok --> D["Result, with its cost recorded"]
    P2 -- ok --> D
```

Today every real provider is local and records a cost of zero. The routing, the caps and the cost records are in place for when you connect a paid service; no paid provider ships with the project. The shell scripts call the HTTP API.

### AI implementation map

| What | Where |
| --- | --- |
| A prompt that turns a topic into a complete video spec: narration, shots, style, music and captions | [prompts/spec-generator.system.md](prompts/spec-generator.system.md) |
| Prompts as versioned artifacts: each change gets a new version by content hash, and variables are validated | [packages/prompts/src/registry.ts](packages/prompts/src/registry.ts) |
| The prompts the application runs for ideas, scripts and image descriptions | [packages/prompts/src/seed.ts](packages/prompts/src/seed.ts) |
| Recovering usable output when a small model returns malformed JSON | [services/worker/src/workers/script.ts](services/worker/src/workers/script.ts) |
| Keeping the same face across images, built as a ComfyUI workflow in code | [packages/providers/src/local/comfyui-image.ts](packages/providers/src/local/comfyui-image.ts) |
| Routing between providers with retries, fallbacks, circuit breaker and spending caps | [packages/routing/src](packages/routing/src) |

### Known limits

- Image generation is the part used the most. Assembly into an mp4 was tested with sample images and audio. A complete run with all the models, from topic to finished video, is still to be verified.
- It is built for local use. The login is a development placeholder, so do not expose the API to the internet.
- The job queue lives in memory. Pending jobs are lost when the app stops.
- The check that a face matches its persona is a placeholder that always passes.
- Automatic content checks are not implemented. Review every video before you publish it.
- Lip-sync failed about half the time during development, on CPU. That figure comes from the development notes, not from a measured test.

### Intended use

This is a general-purpose pipeline for making narrated videos on your own machine: explainers, tutorials, product demos and similar content.

- Do not use it to create sexual content of real people, or to put a real person's face or voice in content they have not agreed to.
- Use only faces and voices you have permission to use, and say that the content is AI-generated when you publish it.
- You are responsible for following the license of each model you download.

### Model licenses

The code is free to use, but some of the models it can download are not free for commercial work.

| Model | Commercial use | Needed? |
| --- | --- | --- |
| SDXL base and refiner | Yes, with the use restrictions in its license | Base yes, refiner optional |
| IP-Adapter | Yes, Apache-2.0 | Optional |
| InstantID | **No**: it relies on InsightFace face models for non-commercial research | Optional, off by default |
| XTTS-v2 | **No**: Coqui Public Model License | Yes, for voice, until it is replaced |
| Wav2Lip | **No**: personal, research and non-commercial use | Optional, off by default |
| YOLOv8 face detector | AGPL-3.0 | Optional, off by default |

`sync-models.sh` downloads the optional image models too, so they are ready if you turn them on. To skip one, delete its line in [models.tsv](infra/comfyui/manifest/models.tsv) first.

Read each license before you use a model in your own work.

### Roadmap

- Replace XTTS-v2 with a voice model that allows commercial use.
- A lip-sync model that works reliably.
- Generated footage, using a rented GPU.
- A web interface.

This is a personal project, shared as is. Feel free to fork it.

### About this repository

This is the public version of a project I developed in a private repository. It starts with a clean history: personal notes and third-party material that can't be redistributed were left out. Updates are published here from time to time.

### License and credits

[Apache-2.0](LICENSE). If you use or build on it, keep the [NOTICE](NOTICE) file and link to this repository.

Built with [ComfyUI](https://github.com/comfyanonymous/ComfyUI), [SDXL](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0), [IP-Adapter](https://github.com/tencent-ailab/IP-Adapter), [InstantID](https://github.com/InstantID/InstantID), [Ollama](https://github.com/ollama/ollama), [XTTS-v2](https://huggingface.co/coqui/XTTS-v2), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Wav2Lip](https://github.com/Rudrabha/Wav2Lip) and [FFmpeg](https://ffmpeg.org/). Each keeps its own license.
