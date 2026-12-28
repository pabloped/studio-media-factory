# Studio Media Factory

[![CI](https://github.com/pabloped/studio-media-factory/actions/workflows/ci.yml/badge.svg)](https://github.com/pabloped/studio-media-factory/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

**Generating an image with AI is easy. Producing finished content still means carrying work from one tool to another:** the script, the images, the voice, the edit, the music, the captions. For the next piece, you do it all over again.

I built **Studio Media Factory** to do that job for me. You describe what you want, and your own tools produce it.

- **It runs on your own GPU.** No cloud account. No fee per image. Every demo on this page was made on a laptop with 8 GB of VRAM.
- **One prompt, and an agent does the work.** A local LLM or a remote one turns your request into a plan, then calls the studio’s tools to produce each step: script, images, voice, editing and captions.
- **It works with the agent you already use.** An MCP server gives any compatible assistant the same tools to orchestrate the whole production.

<p align="center">
  <img src="docs/assets/character-worlds.jpg" alt="The same invented character in a studio, a market, on a mountain trail and in a café" width="100%">
</p>
<p align="center"><em>The same invented character in four settings. Made locally with Studio Media Factory.</em></p>

[See it work](#from-script-to-screen) · [The agent](#one-prompt-and-the-agent-does-the-rest) · [MCP](#bring-the-agent-you-already-use) · [Get started](#setup) · [Features and tools](#features-and-tools) · [Architecture](#architecture-highlights) · [Technical guide](#technical-guide)

## From script to screen

This video started with [six short scenes](scripts/specs/example-project-intro-en.json). Studio Media Factory created an image for each one, added the narration and captions, and put the whole thing together.

<p align="center">
  <img src="docs/assets/script-to-video.gif" alt="A video assembled from six generated images, with motion and fades, shown at double speed" width="480">
</p>
<p align="center"><em>Silent preview at 2× speed. The finished MP4 includes a cloned voice, pans, fades and captions.</em></p>

You can [recreate this video](#reproduce-the-demo) or let the studio write the script. After [setup](#setup), all you need is a topic and a narrator.

```bash
./scripts/generate-video.sh "the benefits of walking every day" mara
```

### Reproduce the demo

```bash
./scripts/run-from-spec.sh scripts/specs/example-project-intro-en.json
```

This runs [the script behind the GIF](scripts/specs/example-project-intro-en.json): six scenes with narration, pans, zooms, fades and captions. It needs:

- The [local setup](#setup), with the app, ComfyUI and XTTS running. The script is already written, so the language model is not used.
- A persona with the handle `mara` and a cloned voice. See step 1 of [Run a video](#run-a-video).

## One prompt, and the agent does the rest

```bash
./scripts/agent.sh "make a 30-second video about the benefits of walking every day, narrated by mara, with four scenes"
```

The built-in agent is an LLM that works with the studio’s tools. **Run it with a local model through Ollama or a remote one through the Claude API.**

It decides each step from what the last tool returned. It can check that your narrator has a voice, write the script, start production, try another approach after an error or tell you what’s missing.

You set the limits on steps, spending and time. Every step is recorded.

[Run the agent and choose a model](#let-the-agent-do-it)

## Bring the agent you already use

Studio Media Factory has an **MCP server**. [Connect any assistant](#use-it-from-an-ai-assistant) that supports [MCP](https://modelcontextprotocol.io) and ask for content in the same conversation.

> *“Turn my outline into a 30-second video with four scenes. Open with a question.”*

Your assistant orchestrates the work with the same tools as the built-in agent. The images, the voice and the video are still made on your computer.

**Add a tool once** and both the built-in agent and connected assistants can use it.

```mermaid
flowchart LR
    A["Built-in agent"] --> T["Shared tools"]
    M["Your assistant, over MCP"] --> T
    S["Scripts and your own apps"] --> API["API and workers"]
    T --> API
    API --> R["Provider router"]
    R --> L["Local tools"]
    R --> H["Hosted providers, optional"]
```

## Architecture highlights

| Built in | What it does |
| --- | --- |
| **AI and deterministic tools in one flow** | Models write, draw and speak. FFmpeg edits, mixes and captions. Both run in the same pipeline, behind the same interfaces. |
| **Governance** | Every agent run has [limits on steps, cost and time](docs/setup/agent.md#limits) and a level that decides which tools it gets. Agents act through the API, with its validation and roles, never around it. |
| **Observability** | Every agent step, model call and cost [is recorded](#what-the-app-records), next to an audit log. |
| **Versioning** | [Prompts have versions](packages/prompts/src/registry.ts), and each model call records the version that produced it. |
| **Resilience** | A [router](#provider-routing) retries a failing provider, moves to a fallback and skips one that keeps failing. |

The [AI implementation map](#ai-implementation-map) points to the code behind each one.

## Local first, not local only

**By default, everything runs on your own machine.** ComfyUI draws the images on your GPU, XTTS-v2 clones the voice, Ollama writes the script and FFmpeg edits the video. Nothing you create is sent to an outside service.

**You choose what runs where.** For example, let [Claude](docs/setup/hosted-llm-claude.md) write the script while your computer creates the images, generates the voiceover and edits the video.

**Already have a favorite tool?** [Add a provider](#provider-routing) for just one step, or [bring your own image models and LoRAs](#bring-your-own-models). The rest of the workflow stays the same.

## Automate as much as you want

Start with one sentence, or decide every line, shot and transition yourself.

| Start with | You choose | Studio Media Factory handles |
| --- | --- | --- |
| **A topic** | Subject and narrator | A short script, one image, voiceover and captions |
| **A topic and a target length** | Duration and optional scene count | Scene planning, image prompts, music mood and video production |
| **A chatbot draft** | Give Claude, ChatGPT or Gemini [this prompt](prompts/spec-generator.copy-paste.md) and edit the JSON it returns | Images, narration, editing and captions from that file |
| **Your own script** | Every line, shot, duration, transition, caption style and music mood | Generating the assets and assembling the MP4 |
| **A list of topics** | One topic per line and a shared narrator | A separate video for each topic, processed in sequence |

Scripts use a [structured JSON format](scripts/specs/README.md). If you choose an external chatbot, it receives the material you send it. You can also write the file yourself or let the local model write the script.

```bash
# Request a three-minute video with several scenes
./scripts/generate-longform.sh "the story of the Silk Road" mara 180

# Queue a list of topics
./scripts/batch-videos.sh data/themes.txt mara
```

You don’t need a video at all. [Generate a few images](#your-first-image) on their own, or [create a character](#images-and-characters) and keep it for later.

### Start from a simple idea

Once you’ve [set up the models](#setup) and created a narrator named Mara, try this.

```bash
./scripts/generate-video.sh "three days hiking in Patagonia" mara
```

The result is a short narrated MP4 of approximately 30 seconds, with a generated image, Mara’s cloned voice and captions. Enable [facial identity preservation](#optional-features) to include Mara’s likeness in the generated image. The script prints the path to the finished file.

**Want a different image for each scene?** Write a [scene-by-scene script](scripts/specs/) and choose the narration, camera movement and transitions. Your narrator can appear on screen or just tell the story.

## One character, many worlds

The four portraits [at the top of this page](#studio-media-factory) are one invented character. Create a character once: [save a portrait as a reference](#images-and-characters), pair it with a voice, and reuse that character across videos.

Reference images guide facial consistency. Results vary by model and scene. Use fictional characters or people who have given permission. See [Intended use](#intended-use).

## Beyond portraits

Generate standalone images or use them as scenes in a video. A landscape can open a travel story, a product shot can anchor a launch video, and a floating island can set the scene for an illustrated adventure.

<p align="center">
  <img src="docs/assets/beyond-portraits.jpg" alt="A landscape, a product, a building, an animal and a fantasy environment" width="100%">
</p>

For an educational presentation, write one scene per talking point. For a documentary, pair narration with period illustrations, slow pans and fades. In either case, set `"useIdentity": false` in the spec to keep the narrator off screen.

## Bring your own models

Change the image model and see how it interprets the same scene.

<p align="center">
  <img src="docs/assets/one-prompt-models.jpg" alt="The same prompt and seed with three different models" width="100%">
</p>
<p align="center"><em>Same prompt, seed and sampling settings. From left to right, SDXL Base 1.0, epiCRealism XL pureFix and Juggernaut XL v11.</em></p>

Use one SDXL-compatible checkpoint at a time. SDXL Base is the default. You can apply one pre-trained LoRA across all images, override the default negative prompt per image and add refinement passes for faces or fine detail. These controls apply to standalone images and, except for the negative prompt, to video scenes. See [Image options](#image-options).

## How it works

```mermaid
flowchart TD
    T["Topic"] --> S["Script and scene plan"]
    J["Your JSON script"] --> P["Produce each scene"]
    S --> P
    P --> I["Generate images"]
    P --> V["Generate narration"]
    I --> E["Edit and assemble"]
    V --> E
    M["Optional music"] --> E
    E --> C["Apply caption settings"]
    C --> F["Export MP4"]
```

Scene lengths are fixed by the plan. Classic captions use estimated timing. Word-by-word captions follow the recorded speech. You review the final cut and decide when to publish.

## Features and tools

| Capability | What you can do | Tools |
| --- | --- | --- |
| Agent | Give a goal in plain words. A model plans the work and does it with the tools of the app, within limits of steps, cost and time, and every step is recorded. | Agent loop, with Ollama or a hosted model |
| AI assistants | Ask an assistant for a video in plain words. It picks or creates the persona, writes the script and produces the video through tools. | MCP server |
| Scriptwriting | Generate a script locally, including through the API, or supply a JSON spec. | Ollama, default `llama3.2:3b`, or an optional hosted model |
| Images | Generate individual images or batches. Choose the subject, aspect ratio, seed and number of variations. | ComfyUI + SDXL |
| Personas | Save a character’s face and voice for future projects. | IP-Adapter or InstantID, XTTS-v2 |
| Narration | Clone a voice from 10–30 seconds of audio for your videos. | XTTS-v2 |
| Editing | Combine still images with pans, zooms, cuts and fades in vertical, landscape or square formats. | FFmpeg |
| Captions | Choose classic, word-by-word in yellow, cyan or green, or none. Word-by-word timing is configured for English. | FFmpeg + whisper.cpp |
| Music | Match a mood to your own tagged tracks in long-form or spec-based videos. The short topic command skips music. | Local music library |
| Lip-sync | Try experimental mouth animation. Failed attempts fall back to the still image. | Wav2Lip on CPU |
| Automation | Run batches or connect your app to generation, review, scheduling and export. | Shell scripts + HTTP API |

You can work with images, personas and scripts independently. Narration, editing, captions and music run inside video production. Developers can add a new provider through an adapter. See [Architecture](#architecture).

## Requirements and status

- **Explore the API** with Node.js 22 or later and placeholder providers.
- **Generate locally** with Docker and an NVIDIA GPU. Development hardware was a laptop with 8 GB of VRAM. See [Setup](#setup) for all dependencies.
- **Current output** uses animated stills. Generated footage is on the roadmap. Lip-sync is experimental. Publishing creates a package you post manually.
- **Licensing** · The code is open source under [Apache-2.0](LICENSE). Check [model licenses](#model-licenses), especially XTTS-v2 and InstantID, before commercial use.

[Setup](#setup) · [Your first image](#your-first-image) · [Run a video](#run-a-video) · [Known limits](#known-limits)

---

## Technical guide

### Setup

From the repository root, install dependencies with Node.js 22 or later and build the packages. If you already have a `.env` file, keep it.

```bash
npm install
npm run build
test -f .env || cp .env.example .env
./scripts/setup-api-keys.sh
```

The last command creates two API keys in `.env`, and the app does not start without them. Every request to the API sends one. The scripts read the operator key from `.env`, and `./scripts/api-key.sh` prints it for the requests you write by hand. The admin key is only needed to read the audit log, test a provider or change a prompt version: print it with `./scripts/api-key.sh admin`. Restart the app after you change a key.

The app does not start without the build. Run `npm run build` again after you update the code.

Check your version with `node --version`. With an older Node.js, `npm run dev:all` fails with `node: bad option: --env-file`. If you use nvm, run `nvm use` in each new terminal: the `.nvmrc` file selects Node.js 22.

#### Explore the API without models

```bash
npm run dev:all
```

In a second terminal, check that the API is running.

```bash
curl http://localhost:3000/healthz
```

This mode uses placeholder providers and keeps everything in memory. It runs the whole workflow but produces no real video, so the video scripts end with `subtitle failed` and `mp4 not found`. That is expected here. Stop the dev server before switching to local models.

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

`sync-models.sh` downloads every model in [the manifest](infra/comfyui/manifest/models.tsv). The total size depends on which models it lists and on their versions. Only `sd_xl_base_1.0.safetensors` is needed to generate an image; the others serve the refiner and the face options.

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
XTTS_SPEAKERS_DIR=/absolute/path/to/studio-media-factory/infra/xtts/speakers
XTTS_TIMEOUT_MS=300000
VOICE_DEFAULT_VENDOR=local-xtts

EDITING_DEFAULT_VENDOR=local-ffmpeg
SUBTITLE_DEFAULT_VENDOR=local-ffmpeg-subtitle
```

`SERVICE_NAME=all` runs the API and the workers in one process. `npm run dev:all` does the same whatever the value is, so this line only matters if you start the API with `npm run dev:api`.

`POSTGRES_PASSWORD` is the password Postgres sets when it first creates the database, and `DATABASE_URL` is how the app connects, so the password must be the same in both. `infra/postgres/scripts/start.sh` reads `POSTGRES_PASSWORD` from `.env`. To use another password, change both lines before you run that script for the first time; after that, the database keeps the password it was created with.

`XTTS_SPEAKERS_DIR` is the folder where the app saves each voice sample so that XTTS can find it. Write the absolute path of `infra/xtts/speakers` in your copy of the repository. Without this line, cloning a voice fails.

`XTTS_TIMEOUT_MS` is how long the app waits for each piece of narration, in milliseconds. The default is 60000. XTTS runs on the CPU by default, and there one piece can take longer than that. It takes longer still while images are generated at the same time: in one test video a single piece was still not ready after 180 seconds. When the time runs out, the app starts the narration again.

Leave `VIDEO_DEFAULT_VENDOR`, `LIPSYNC_DEFAULT_VENDOR` and `ANALYTICS_DEFAULT_VENDOR` on `mock`. There is no real video provider (videos are animated stills), lip-sync is one of the optional features below, and analytics is still a placeholder.

**3. Start the app.** It creates its tables the first time, and updates them when you update the code:

```bash
npm run dev:all
```

#### Optional features

Each one is off until you set it up.

| Feature | What to do |
| --- | --- |
| Same face in every image | Set the InstantID values in `.env`. Without them, the reference photos are ignored. The first image made with InstantID downloads one more face model (about 280 MB) and fails until you move its files up one folder: see step 2 of [InstantID in the image guide](docs/setup/improving-image-generation-quality.md#12--instantid--implemented). IP-Adapter is the alternative, but it only uses photos saved with role `body` or `any`, and `create-persona.sh` saves them with role `face`. See the [image guide](docs/setup/improving-image-generation-quality.md). |
| Sharper images | Set `COMFYUI_PROFILE=premium`, `COMFYUI_REFINER_MODEL`, `COMFYUI_HIRESFIX_ENABLED` or `COMFYUI_FACEDETAILER_ENABLED` in `.env`. Each one makes an image slower. With several at once, an image can take longer than the 5 minutes the app waits for ComfyUI, and then it is not saved: see "When an image takes too long" under Image options. See [Image options](#image-options) and the [image guide](docs/setup/improving-image-generation-quality.md). |
| Word-by-word captions | Run `infra/whisper/scripts/start.sh`, then set `LOCAL_WHISPER_PROVIDER_ENABLED=true` and `WHISPER_BASE_URL=http://localhost:8022`. Until then a script with a `tiktok-` caption style is refused. The default model is English only. See [infra/whisper](infra/whisper/README.md). |
| Background music | Create `infra/music/library`, add tracks and their tags as described in [infra/music](infra/music/README.md), then set `MUSIC_LIBRARY_DIR` and `MUSIC_DEFAULT_VENDOR=local-music-library`. |
| Even voice loudness | Set `VOICE_POSTPROCESS_ENABLED=true`. |
| Lip-sync (beta) | See [infra/lipsync](infra/lipsync/README.md). |

### Your first image

This is the shortest test that the local models work. It needs the setup above, with the app running (`npm run dev:all`). Open a second terminal at the repository root.

**1. Write one prompt in a file:**

```bash
mkdir -p data
echo 'a quiet mountain lake at sunrise, mist over the water' > data/prompts.txt
```

The `data/` folder is ignored by git, so your own files stay out of the repository.

**2. Send it:**

```bash
./scripts/run-batch.sh data/prompts.txt 60 scenery
```

The script creates a persona named `scenery`, sends the prompt and waits 60 seconds. The image is made in the background, so it can finish after the script ends. The first image takes longer, because ComfyUI has to load the model.

For each image, the terminal that runs the app prints a line with the message `ComfyUI: generating image`, the model and the profile.

**3. Watch it in ComfyUI.** ComfyUI has its own web page. Open `http://localhost:8188` in a browser to see the queue. Each finished image appears in its Media Assets panel, under Generated.

That page also offers workflow templates. The app does not use them: it builds its own workflow. The templates marked "API" call paid cloud services and do not run on your machine.

**4. Find the file.** The image is saved in two places:

- `infra/comfyui/output/`, with a name that starts with `aivg_`. This is the file ComfyUI wrote.
- The folder you set in `LOCAL_ASSET_STORAGE_PATH`, under `tenants/<tenant>/personas/<persona id>/<run id>/image/`. This is the copy the app keeps and the API lists.

```bash
ls infra/comfyui/output/
find /absolute/path/for/your/videos -name '*.png'
```

The next section explains the script, the API request and the image options.

### Images and characters

You can generate images without making a video.

Every image belongs to a persona, which here is just a named profile. A persona with no reference images adds nothing to the picture, so use one for landscapes, products and other subjects. A persona with reference images puts its face in every image it generates. The model, LoRA and other image settings are shared by images and videos.

**Many images from a file of prompts.** One prompt per line. The script creates the persona if it does not exist.

```bash
./scripts/run-batch.sh data/prompts.txt 20 scenery
```

The arguments are the prompt file, the pause in seconds between prompts, and the persona handle. Images are made one at a time, so use a pause about as long as one image takes on your machine. A persona with reference images needs a longer pause: with InstantID, the higher resolution pass and the face detail pass, one image can take several minutes. The script makes one vertical (`9:16`) image per prompt.

To get another format, add it as a fourth argument: `9:16`, `1:1`, `16:9`, `4:5` or `2:3`.

```bash
./scripts/run-batch.sh data/prompts.txt 20 scenery 2:3
```

To give one prompt its own negative prompt, write it after ` --neg ` on the same line. It replaces the default negative prompt for that image. A line without it uses the default.

```text
a red fox standing in fresh snow, soft overcast light --neg people, text, watermark
a quiet mountain lake at sunrise, mist over the water
```

A persona created this way has no voice. To use it in videos too, run `create-persona.sh` with its handle as shown in [Run a video](#run-a-video): the script adds the face and the voice to a persona that already exists.

**One request through the API.** List your personas to get the `personaId`:

```bash
curl -s http://localhost:3000/api/v1/personas \
  -H "Authorization: Bearer $(./scripts/api-key.sh)" | jq -r '.items[] | "\(.handle)  \(.id)"'
```

```bash
curl -X POST http://localhost:3000/api/v1/assets/image \
  -H "Authorization: Bearer $(./scripts/api-key.sh)" \
  -H 'content-type: application/json' \
  -d '{"personaId":"<id>","prompt":"portrait of a travel photographer in a studio, soft light","aspect":"4:5","count":4,"seed":42}'
```

Add `"negativePrompt":"…"` to the request to replace the default negative prompt for those images.

The response is `{"jobId":"…","pipelineRunId":"…"}`. The images are made in the background. Use the `pipelineRunId` to follow the job and list its images:

```bash
curl -s http://localhost:3000/api/v1/render-jobs/<pipelineRunId> \
  -H "Authorization: Bearer $(./scripts/api-key.sh)"
curl -s "http://localhost:3000/api/v1/assets?pipelineRunId=<pipelineRunId>" \
  -H "Authorization: Bearer $(./scripts/api-key.sh)" | jq -r '.items[].storagePath'
```

**Find the images.** Each `storagePath` is relative to `LOCAL_ASSET_STORAGE_PATH`, in the form `tenants/<tenant>/personas/<persona id>/<run id>/image/`.

**Keep the same face.** Pick the image you like and save it as the reference of the persona. With InstantID set up, later images keep that face. IP-Adapter ignores an image saved with role `face`: if you use IP-Adapter, send `"roles":["any"]` instead.

```bash
curl -X POST http://localhost:3000/api/v1/personas/<id>/visual-identity-from-paths \
  -H "Authorization: Bearer $(./scripts/api-key.sh)" \
  -H 'content-type: application/json' \
  -d '{"paths":["/absolute/path/to/the-image.png"],"roles":["face"]}'
```

Choose the reference with its framing in mind. InstantID repeats the position and the size of the face of the reference in every image: a tight portrait gives close-ups, and a reference where the face is smaller gives wider shots with less detail in the face. Saving a new reference replaces the one before. See "When every image is a close-up" under [Image options](#image-options).

The four images [at the top of this page](#studio-media-factory), described under [One character, many worlds](#one-character-many-worlds), are one persona with one reference image, in four prompts.

<p align="center">
  <img src="docs/assets/invented-people.jpg" alt="Four different invented people in four scenes" width="100%">
</p>
<p align="center"><em>Invented people. Four different people, none of them real, made with a persona that has no reference image.</em></p>

#### Image options

| Option | Status | How |
| --- | --- | --- |
| Image from a text description | Available | Prompt in the request |
| Format | Available | `9:16`, `1:1`, `16:9`, `4:5` or `2:3` in the request, or as the fourth argument of `run-batch.sh`. Images are generated at sizes SDXL handles well: 768×1344, 1024×1024, 1344×768, 832×1024 and 832×1216, in that order. The higher resolution pass makes them larger |
| Number of images and seed | Available | `count` from 1 to 8, and `seed`, in the request. Without a seed, each request uses a random one. With the same seed, prompt, model and settings, the same machine should give the same image again; a different GPU, driver or version of ComfyUI can change it |
| Another SDXL model | Needs configuration | `COMFYUI_MODEL` and `COMFYUI_PROFILE` (`sdxl`, `premium` or `turbo`) |
| Steps, CFG, sampler and scheduler | Needs configuration | `COMFYUI_STEPS`, `COMFYUI_CFG`, `COMFYUI_SAMPLER` and `COMFYUI_SCHEDULER`. Each one replaces the value of the profile |
| SDXL refiner | Needs configuration | `COMFYUI_REFINER_MODEL` |
| One LoRA | Needs configuration | `COMFYUI_LORA` and `COMFYUI_LORA_STRENGTH`. It applies to every image, not to one persona. Training a LoRA is not part of this project |
| Negative prompt | Available | `COMFYUI_NEGATIVE_PROMPT` sets the default for every image you request on its own (`run-batch.sh` or the image request). To use another one for a single image, send `negativePrompt` in the request, or write it after ` --neg ` on a line of the prompt file. It replaces the default; it is not added to it. The images of a video use a fixed negative prompt instead |
| Same face from reference images | Needs configuration | IP-Adapter uses every reference image with role `body` or `any`; InstantID uses one, with role `face` or `any` |
| Face detail pass | Needs configuration | `COMFYUI_FACEDETAILER_ENABLED`. It finds each face in the finished image and makes it again with more detail. It works with or without reference images: with InstantID and a persona that has a reference image, the face keeps the identity of the persona; without them, the same face gets more detail. An image with no face is left as it is |
| Higher resolution pass | Needs configuration | `COMFYUI_HIRESFIX_ENABLED` |
| Check that a face matches its persona | Placeholder | Always passes |
| Your own ComfyUI workflow file | Not supported | The workflow is built in code, in [comfyui-image.ts](packages/providers/src/local/comfyui-image.ts) |

How real a face looks depends on the model you load. The [image guide](docs/setup/improving-image-generation-quality.md) explains each option.

**Use the settings a model recommends.** The page of a model often lists the steps, CFG, sampler and scheduler that work best with it. A profile sets all four. To change one, set its own value in `.env` and restart the app:

```bash
COMFYUI_STEPS=30
COMFYUI_CFG=3.5
COMFYUI_SAMPLER=dpmpp_2m_sde
COMFYUI_SCHEDULER=karras
```

The sampler and the scheduler use the names ComfyUI knows, which differ from the names on most model pages: "DPM++ 2M SDE" is `dpmpp_2m_sde`. ComfyUI rejects the image when it does not know a name. List the valid names while ComfyUI is running:

```bash
curl -s http://127.0.0.1:8188/object_info/KSampler \
  | jq '.KSampler.input.required | {samplers: .sampler_name[0], schedulers: .scheduler[0]}'
```

**Check which model is used.** Look at the terminal that runs the app:

- When the app starts, it prints one line with the message `image provider: ComfyUI settings`. The line has the model, the profile, the steps, CFG, sampler and scheduler, the refiner, the LoRA, and whether InstantID, IP-Adapter, the higher resolution pass and the face detail pass are set up. Use it to check a change in `.env` right after a restart.
- For each image, it prints one line with the message `ComfyUI: generating image` and what that image uses.

When an image is finished, its model is also written to `tmp/model-calls.jsonl`. The time in that file is UTC:

```bash
grep '"capability":"image"' tmp/model-calls.jsonl | tail -1 | jq -c '{ts, model, latencyMs}'
```

**When an image takes too long.** The app waits 5 minutes for ComfyUI to finish an image. InstantID, the higher resolution pass and the face detail pass together can take longer: on the 8 GB laptop this project was developed on, one image with all three at 30 steps took about 11 minutes. When the wait ends, the app asks for the same image again. ComfyUI still finishes the first one, but the app does not save it, so the file is only in `infra/comfyui/output/`.

Check the last image call:

```bash
grep '"capability":"image"' tmp/model-calls.jsonl | tail -1 | jq -c '{ts, latencyMs, error: .error.message}'
```

The error `ComfyUI poll timeout after 300000ms` means the wait ended. Set a longer wait in `.env`, in milliseconds, and restart the app. This one is 20 minutes:

```bash
COMFYUI_TIMEOUT_MS=1200000
```

To make each image faster instead, find the slowest pass and turn it off. The ComfyUI log has the time of each pass:

```bash
docker logs --tail 200 aivg-comfyui 2>&1 | tr '\r' '\n' | grep -E '100%\||Prompt executed|Requested to load'
```

Each pass prints its line twice, with the number of steps, the time it took and the seconds per step:

```text
100%|██████████| 30/30 [00:54<00:00,  1.83s/it]
100%|██████████| 18/18 [02:52<00:00,  9.59s/it]
100%|██████████| 30/30 [04:38<00:00,  9.29s/it]
[INFO] Prompt executed in 00:10:55
```

- The first line with all the steps (`30/30` here) is the base image.
- The line with fewer steps (`18/18`, 60% of them) is the higher resolution pass.
- A second line with all the steps is the face detail pass.
- `Prompt executed in` is the total for one image.

**When every image is a close-up.** InstantID copies two things from the reference image: the features of the face, and where the face is and how large. With a reference that is a tight portrait, each new image puts the face at the same size, so the prompt has no room for the body or the scene. Two values in `.env` loosen this. Restart the app after you change them:

```bash
COMFYUI_INSTANTID_CN_STRENGTH=0.4
COMFYUI_INSTANTID_END_AT=0.5
```

- `COMFYUI_INSTANTID_CN_STRENGTH` is how strongly the position and size of the face are copied. The default is 0.65.
- `COMFYUI_INSTANTID_END_AT` is the part of the steps where InstantID is active. The default is 1.0, which is all of them.

Lower values give the prompt more freedom and a face that matches less. The face detail pass makes the face again at the end, so it gets some of the match back.

**Two warnings from ComfyUI you can ignore.** With InstantID, the ComfyUI log prints `onnxruntime is not built with CUDA 12.x support` and `Specified provider 'CUDAExecutionProvider' is not in available provider names`. They mean that InsightFace, which finds the face in the reference image, runs on the CPU. The images are not affected. The samplers with `sde` in the name also print `Should have tb<=t1`, which is a rounding message.

### Run a video

Run these commands in a second terminal, from the repository folder. Replace the sample paths with your own files. Only use a face and voice you have permission to use.

**1. Create a reusable persona.**

```bash
LANG_CODE=en ./scripts/create-persona.sh mara "Mara" /path/to/face.jpg /path/to/voice.wav "travel"
```

The arguments are the handle, the display name, the face photo, the voice recording, and the persona's niche. The paths can be relative to the folder you are in. When a step fails, the script says why and stops; fix the cause and run the same command again, and it adds what the persona lacks.

The niche is optional, and it steers what the persona talks about: the local model writes each idea for the persona, so a topic far from the niche is pulled toward it. Asked for "why small AI models matter", a persona with the niche `travel` produced a video about AI travel guides. Give a persona the niche of the topics you will ask it for. Set `LANG_CODE` to the recording language, such as `es` for Spanish.

- **Face:** a photo, or an image you made with the app. For several photos of the same face, separate the paths with commas.
- **Voice:** 10–30 seconds of clean speech from one speaker, with no music or background noise, as a mono WAV file at 22050 Hz. Convert any recording with ffmpeg:

  ```bash
  ffmpeg -i recording.m4a -ar 22050 -ac 1 voice.wav
  ```

  [infra/xtts](infra/xtts/README.md) explains what makes a good sample.

The handle must be new. If a persona with that handle exists, the script stops with `could not create the persona`.

The script needs both files. To add a voice to a persona that has none, call the API. `GET /api/v1/personas` lists the persona ids.

```bash
curl -s -X POST -H "Authorization: Bearer $(./scripts/api-key.sh)" -H 'content-type: application/json' \
  http://localhost:3000/api/v1/personas/<personaId>/voice-profile-from-path \
  -d '{"path":"/absolute/path/to/voice.wav","language":"en"}'
```

**2. Choose one input.**

```bash
# A topic: one shot, about 30 seconds
./scripts/generate-video.sh "three days hiking in Patagonia" mara

# A topic, as a longer video with several shots (here about 180 seconds:
# the video lasts as long as the narration the local model writes)
./scripts/generate-longform.sh "the story of the Silk Road" mara 180

# A spec saved from a chatbot
./scripts/run-from-spec.sh my-video.json

# A hand-written example
./scripts/run-from-spec.sh scripts/specs/example-tech-en.json
```

Videos made from a topic show the persona on screen unless you put `FACE=off` in front of the command, as shown below. In a spec file the same choice is `"useIdentity": false`: the persona then only gives the voice, and each image follows its own description. A video always needs a persona with a voice.

Motion, fades, caption style, music and visual style are set in the spec file. [scripts/specs](scripts/specs/README.md) documents every field, and `example-full-quality-en.json` uses all of them. That example and `example-generated-en.json` use word-by-word captions, which need Whisper: see [Optional features](#optional-features). Without it the app refuses the spec at once and says so, and the caption style `classic` works.

For a batch, put one topic per line in `data/themes.txt` and run `./scripts/batch-videos.sh data/themes.txt mara`.

In the commands that start from a topic, the local model also writes what each image shows, and the persona appears in it. When the persona should only narrate, put `FACE=off` in front: its face is not used, the model is asked for scenes with no person in them, and each image takes a minute or two instead of three or four. A small model does not always keep people out of a scene.

```bash
FACE=off ./scripts/generate-video.sh "why small AI models matter" mara
FACE=off ./scripts/generate-longform.sh "the story of the Silk Road" mara 60 4
```

A video takes several minutes. The voice is the slowest step, because XTTS runs on the CPU by default: in one test it needed about 4.5 minutes for 40 seconds of narration. While a script waits on the voice, `infra/xtts/scripts/logs.sh` shows the progress.

A video with several shots needs one image for each. An image that keeps the face of the persona takes 3 to 4 minutes on a laptop GPU of 8 GB, so the 13 shots of a video of 180 seconds take about 45 minutes. `generate-longform.sh` waits 10 minutes plus 5 for each shot; `WAIT_MIN=120 ./scripts/generate-longform.sh ...` sets another limit. When the wait ends first, the app goes on working and the script says how to follow the job.

The narration decides how long a video is. The script asks the local model for the amount of text that fits in the seconds you gave, and a small model keeps to it only roughly. When it writes too much, the sentences that do not fit are dropped from the end. The pace of the cloned voice also changes from one run to the next. So take the length as approximate: a video can come out a quarter shorter or longer than what you asked for.

**3. Find the result.** Each script prints the path of the MP4. It looks in the folder you set as `LOCAL_ASSET_STORAGE_PATH` in `.env`; you do not need to export the variable in the terminal. Check the narration, the face and the caption timing yourself.

While they run, the scripts that start from a topic print the idea and the script the model wrote (hook, beats and call to action). Every script prints the script id as `SID=…`. To read the script again later:

```bash
curl -s http://localhost:3000/api/v1/scripts/<scriptId> \
  -H "Authorization: Bearer $(./scripts/api-key.sh)" | jq '.structure'
```

The scripts stop there. The API goes further: each finished video gets a review task (`/api/v1/reviews`), and the publishing step refuses a video whose review is pending or rejected. Publishing writes a package for you to post by hand, in the folder set by `MANUAL_EXPORT_DIR`. These steps run in the automated test with placeholder providers. Analytics is still a placeholder.

**4. Review and publish (optional).** Set `MANUAL_EXPORT_DIR` in `.env` and restart the app first. Each command returns an `id` that the next one needs.

```bash
H="Authorization: Bearer $(./scripts/api-key.sh)"
J='content-type: application/json'
API=http://localhost:3000/api/v1

# List the pending reviews, then approve the one for your video
curl -s -H "$H" $API/reviews | jq '.items[] | {id, stage, assetId}'
curl -s -X POST -H "$H" -H "$J" $API/reviews/<reviewId>/approve -d '{"note":"looks good"}'

# Create a publishing account for the persona (once)
curl -s -X POST -H "$H" -H "$J" $API/publishing-accounts \
  -d '{"personaId":"<personaId>","platform":"manual","accountHandle":"mara"}'

# Schedule the reviewed video, then publish it
curl -s -X POST -H "$H" -H "$J" $API/schedules \
  -d '{"accountId":"<accountId>","assetId":"<assetId>","caption":"Three days in Patagonia","hashtags":["#travel"],"scheduledFor":"2027-01-15T12:00:00Z"}'
curl -s -X POST -H "$H" -H "$J" $API/posts -d '{"scheduleId":"<scheduleId>"}'
```

To reject a review instead, send `{"reason":"..."}` to `$API/reviews/<reviewId>/reject`.

There is a guide for each service in [docs/setup](docs/setup/README.md), and every setting is listed in [docs/configuration](docs/configuration/environment-variables.md).

### Let the agent do it

The agent takes a goal in plain words. A language model plans the work and does it by calling the tools of the app, one step at a time, deciding each step from what the last one returned.

```bash
./scripts/agent.sh "make a 30-second video about the benefits of walking every day, narrated by mara, with four scenes"
```

It prints each step as it happens: what the model said, each tool it called and what came back. A run stops at its limits of steps, cost and time, and `Ctrl+C` cancels it. By default the agent cannot approve a review or publish, so the finished video waits for you.

The agent needs a model that calls tools well for many steps. The default local model is too small for that; use a larger one in Ollama, or the optional [hosted model](docs/setup/hosted-llm-claude.md). The [agent guide](docs/setup/agent.md) covers the models, the limits, the levels and the trace of a run.

### Use it from an AI assistant

An MCP server gives an AI assistant tools over the API: list, check and create personas, generate images, save a script, produce its video, follow the job and get the files. The assistant plans the work and writes the script. The images, the voice and the video are still generated on your computer.

Build the project, then add the server to your MCP client. The client starts it with one command, the path of a script:

```bash
npm run build
```

```json
{
  "mcpServers": {
    "studio-media-factory": {
      "command": "/absolute/path/to/studio-media-factory/scripts/mcp-server.sh"
    }
  }
}
```

Then ask in plain words, for example: *"Make a 30-second video about the benefits of walking every day, narrated by mara, with four scenes."*

A client that takes an address instead of a command can use the same server over HTTP. Start it with `./scripts/mcp-server.sh --http`, and give the client the address `http://127.0.0.1:3333/mcp` and the header `Authorization: Bearer <key>`. The key is `MCP_HTTP_KEY` in `.env`, a key of the MCP server only, created by `./scripts/setup-api-keys.sh`. The server listens on your computer only. See [Connect over HTTP](docs/setup/mcp-server.md#connect-over-http).

By default the assistant cannot approve a review or publish: a finished video waits for your review. You can raise that level on purpose. The server holds the operator key only, so it can never administer the app. The [MCP guide](docs/setup/mcp-server.md) lists the tools, the levels and the settings.

### Containers

The models and the programs that run them are other people's code. ComfyUI in particular loads custom nodes and model files, and both can run code. So each one runs in its own Docker container instead of directly on your computer.

| Container | Runs as | Linux capabilities | What it reaches on your disk |
|---|---|---|---|
| ComfyUI | An unprivileged user | All dropped | Its folders in `infra/comfyui`: models, custom nodes, input and output |
| XTTS | An unprivileged user | All dropped | Its folders in `infra/xtts`: models, speakers and output |
| Postgres | The `postgres` user of the image | All dropped, except the five it needs for its data folder | `infra/postgres/data` |
| Ollama | root | The default set of Docker | `infra/ollama/data` |
| whisper.cpp | root | The default set of Docker | Its folders in `infra/whisper`: models and output |
| Wav2Lip | root | The default set of Docker | Its folders in `infra/lipsync`: checkpoints and output |

What holds for all of them:

- **This computer only.** Each one is published on `127.0.0.1`, so no other machine can connect to it.
- **Its own folders only.** A container sees the folders in the table and nothing else of your disk.
- ComfyUI, XTTS and Postgres also cannot gain new privileges once started.

What a container does not give you:

- **It is not cut off from the internet.** The containers can connect out, which is how they download their models.
- **Ollama, whisper.cpp and Wav2Lip are not hardened** beyond the two points above. They run as root inside their container, with the capabilities Docker gives by default.
- **The application is not in a container.** The API, the workers, FFmpeg and the scripts run directly on your machine, as your user.
- **It is not a guarantee.** A container limits what a custom node or a model file can reach. Install them only from sources you trust.

**When your personas or your models seem to be gone.** Under WSL, Docker Desktop can start the containers again before the folders of WSL are available, for example after a restart of Windows. A container then gets an empty folder in place of its own: Postgres creates a new, empty database, so no persona exists, and ComfyUI has no models. Nothing is lost. The folders are intact. This command says which containers see the wrong folder, and how to bring them back:

```bash
./scripts/check-containers.sh
```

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

With `DATABASE_URL` set, every record is stored in Postgres: personas, scripts, jobs and assets, and also reviews, schedules, the audit log, the cost records, the model calls and the prompt versions. Only the job queue is in memory.

#### Provider routing

Each ability, such as images or voice, sits behind an interface. A router decides which provider answers each request, retries when one fails, moves to a fallback, and records what each call cost. A circuit breaker skips a provider that keeps failing.

```mermaid
flowchart LR
    W["A step needs an image"] --> P1["First provider"]
    P1 -- fails --> RT["Retry"]
    RT -- still failing --> P2["Fallback provider"]
    P1 -- ok --> D["Result, with its cost recorded"]
    P2 -- ok --> D
```

The router can also check a call against a spending cap per asset, per persona and per month before it is made. No call asks for that check yet, so the caps do not act; it is the next step in the [roadmap](ROADMAP.md). The [agent](docs/setup/agent.md) has a spending limit of its own for each run, which does act.

Every provider that is on by default is local and records a cost of zero. One paid provider ships with the project, off by default: a [hosted language model](docs/setup/hosted-llm-claude.md), which records what each call cost. It is used only where you name it and is never a fallback for a local model. The shell scripts call the HTTP API.

#### What the app records

The app keeps a record of what it does in five places. Run these in a second terminal while the app is running.

| Record | Where | What it has |
| --- | --- | --- |
| Model calls | `GET /api/v1/model-calls` | One record for each call to a provider: the provider, the model, the input with its prompt, the output, the time it took, the error, if any, and the prompt version that was used. Add `?pipelineRunId=` for the calls of one job. Needs the `admin` role |
| Model calls, as a file | `tmp/model-calls.jsonl` | The same calls, one line each, to follow with `tail` |
| Image prompts of a video | `tmp/image-prompts.jsonl` | One line for each image of a video: the scene from the script and the final prompt sent to the image model. An image you request on its own is not written here; its prompt is in the model calls |
| Audit log | `GET /api/v1/audit` | One entry when an asset is generated and one when it is checked. Needs the `admin` role |
| Costs | `GET /api/v1/costs/summary` and `/costs/records` | One record for each call, and the total for the last 30 days |

```bash
tail -1 tmp/model-calls.jsonl | jq '{ts, capability, vendor, model, latencyMs}'
tail -1 tmp/image-prompts.jsonl | jq '{ts, scene, finalPrompt}'
curl -s http://localhost:3000/api/v1/audit \
  -H "Authorization: Bearer $(./scripts/api-key.sh admin)" | jq '.items[-3:]'
curl -s http://localhost:3000/api/v1/costs/summary \
  -H "Authorization: Bearer $(./scripts/api-key.sh)"
```

The limits today:

- With Postgres, the model calls, the audit log and the cost records survive a restart. Without it they are kept in memory and are empty after each restart. The two files stay on disk either way.
- The total cost is zero while every provider in use is local. The optional hosted language model records what each call cost.
- The state of a job is in `GET /api/v1/render-jobs/<pipelineRunId>`, and the terminal that runs the app prints its log. There are no metrics, traces or alerts.

### AI implementation map

| What | Where |
| --- | --- |
| A prompt that turns a topic into a complete video spec: narration, shots, style, music and captions | [prompts/spec-generator.system.md](prompts/spec-generator.system.md) |
| Prompt templates with versions, a status for each version and validated variables. They are stored in Postgres, one active version for each template, and each model call records the version that produced it | [packages/prompts/src/registry.ts](packages/prompts/src/registry.ts) |
| The prompts the application runs for ideas, scripts and image descriptions | [packages/prompts/src/seed.ts](packages/prompts/src/seed.ts) |
| Recovering usable output when a small model returns malformed JSON | [services/worker/src/workers/script.ts](services/worker/src/workers/script.ts) |
| Keeping the same face across images, built as a ComfyUI workflow in code | [packages/providers/src/local/comfyui-image.ts](packages/providers/src/local/comfyui-image.ts) |
| Routing between providers with retries, fallbacks, a circuit breaker and the cost of each call recorded | [packages/routing/src](packages/routing/src) |
| An agent loop: a model works on a goal by calling tools, with limits of steps, cost and time, cancellation, and a stored trace of every step | [packages/agent/src/loop.ts](packages/agent/src/loop.ts) |
| Tool calling behind one interface for a local model (Ollama) and a hosted one (Claude API), with the cost of each call recorded | [packages/providers/src](packages/providers/src) |
| Tools a model can call, with inputs taken from the API schemas and three levels of autonomy: create, review, publish | [packages/agent-tools/src](packages/agent-tools/src) |
| An MCP server that offers those tools to any AI assistant, over stdio and over Streamable HTTP, with the operator key only | [services/mcp/src](services/mcp/src) |

### Known limits

- It is built for local use. Access is controlled by two API keys, with no user accounts, no rate limit and no encryption of the connection, so do not expose the API to the internet.
- The job queue lives in memory. Pending jobs are lost when the app stops, and the API and the workers have to run in one process, which is what `npm run dev:all` does.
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
- Automatic camera motion for topic-based videos.
- Scene duration aligned with actual narration timing.
- Configurable automatic transitions.
- Optional automatic music selection across all video generation modes.
- Speech-aligned caption timing improvements.
- A web interface.

The full list, in the order I plan to work on it, is in [ROADMAP.md](ROADMAP.md).

This is a personal project, shared as is. Bug reports and ideas are welcome as issues. I am not reviewing pull requests yet; feel free to fork it.

### About this repository

This is the public version of a project I developed in a private repository. It starts with a clean history: personal notes and third-party material that can't be redistributed were left out. Updates are published here from time to time.

Before publishing it I set the project up from zero by following this README, step by step. [docs/findings.md](docs/findings.md) lists everything that was wrong, missing or unclear, and what was done about each one.

### License and credits

[Apache-2.0](LICENSE). If you use or build on it, keep the [NOTICE](NOTICE) file and link to this repository.

Built with [ComfyUI](https://github.com/comfyanonymous/ComfyUI), [SDXL](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0), [IP-Adapter](https://github.com/tencent-ailab/IP-Adapter), [InstantID](https://github.com/InstantID/InstantID), [Ollama](https://github.com/ollama/ollama), [XTTS-v2](https://huggingface.co/coqui/XTTS-v2), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Wav2Lip](https://github.com/Rudrabha/Wav2Lip) and [FFmpeg](https://ffmpeg.org/). Each keeps its own license.
