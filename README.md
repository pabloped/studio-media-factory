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

[See it work](#from-script-to-screen) · [The agent](#one-prompt-and-the-agent-does-the-rest) · [MCP](#bring-the-agent-you-already-use) · [Get started](docs/technical-guide.md#setup) · [Features and tools](#features-and-tools) · [Architecture](#architecture-highlights) · [Technical guide](docs/technical-guide.md)

## From script to screen

This video started with [six short scenes](scripts/specs/example-project-intro-en.json). Studio Media Factory created an image for each one, added the narration and captions, and put the whole thing together.

<p align="center">
  <img src="docs/assets/script-to-video.gif" alt="A video assembled from six generated images, with motion and fades, shown at double speed" width="480">
</p>
<p align="center"><em>Silent preview at 2× speed. The finished MP4 includes a cloned voice, pans, fades and captions.</em></p>

You can [recreate this video](#reproduce-the-demo) or let the studio write the script. After [setup](docs/technical-guide.md#setup), all you need is a topic and a narrator.

```bash
./scripts/generate-video.sh "the benefits of walking every day" mara
```

### Reproduce the demo

```bash
./scripts/run-from-spec.sh scripts/specs/example-project-intro-en.json
```

This runs [the script behind the GIF](scripts/specs/example-project-intro-en.json): six scenes with narration, pans, zooms, fades and captions. It needs:

- The [local setup](docs/technical-guide.md#setup), with the app, ComfyUI and XTTS running. The script is already written, so the language model is not used.
- A persona with the handle `mara` and a cloned voice. See step 1 of [Run a video](docs/technical-guide.md#run-a-video).

## One prompt, and the agent does the rest

```bash
./scripts/agent.sh "make a 30-second video about the benefits of walking every day, narrated by mara, with four scenes"
```

The built-in agent is an LLM that works with the studio’s tools. **Run it with a local model through Ollama or a remote one through the Claude API.**

It decides each step from what the last tool returned. It can check that your narrator has a voice, write the script, start production, try another approach after an error or tell you what’s missing.

You set the limits on steps, spending and time. Every step is recorded.

[Run the agent and choose a model](docs/technical-guide.md#let-the-agent-do-it)

## Bring the agent you already use

Studio Media Factory has an **MCP server**. [Connect any assistant](docs/technical-guide.md#use-it-from-an-ai-assistant) that supports [MCP](https://modelcontextprotocol.io) and ask for content in the same conversation.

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
| **Observability** | Every agent step, model call and cost [is recorded](docs/technical-guide.md#what-the-app-records), next to an audit log. |
| **Versioning** | [Prompts have versions](packages/prompts/src/registry.ts), and each model call records the version that produced it. |
| **Resilience** | A [router](docs/technical-guide.md#provider-routing) retries a failing provider, moves to a fallback and skips one that keeps failing. |

The [AI implementation map](#ai-implementation-map) points to the code behind each one.

## Local first, not local only

**By default, everything runs on your own machine.** ComfyUI draws the images on your GPU, XTTS-v2 clones the voice, Ollama writes the script and FFmpeg edits the video. Nothing you create is sent to an outside service.

**You choose what runs where.** For example, let [Claude](docs/setup/hosted-llm-claude.md) write the script while your computer creates the images, generates the voiceover and edits the video.

**Already have a favorite tool?** [Add a provider](docs/technical-guide.md#provider-routing) for just one step, or [bring your own image models and LoRAs](#bring-your-own-models). The rest of the workflow stays the same.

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

You don’t need a video at all. [Generate a few images](docs/technical-guide.md#your-first-image) on their own, or [create a character](docs/technical-guide.md#images-and-characters) and keep it for later.

### Start from a simple idea

Once you’ve [set up the models](docs/technical-guide.md#setup) and created a narrator named Mara, try this.

```bash
./scripts/generate-video.sh "three days hiking in Patagonia" mara
```

The result is a short narrated MP4 of approximately 30 seconds, with a generated image, Mara’s cloned voice and captions. Enable [facial identity preservation](docs/technical-guide.md#optional-features) to include Mara’s likeness in the generated image. The script prints the path to the finished file.

**Want a different image for each scene?** Write a [scene-by-scene script](scripts/specs/) and choose the narration, camera movement and transitions. Your narrator can appear on screen or just tell the story.

## One character, many worlds

The four portraits [at the top of this page](#studio-media-factory) are one invented character. Create a character once: [save a portrait as a reference](docs/technical-guide.md#images-and-characters), pair it with a voice, and reuse that character across videos.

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

Use one SDXL-compatible checkpoint at a time. SDXL Base is the default. You can apply one pre-trained LoRA across all images, override the default negative prompt per image and add refinement passes for faces or fine detail. These controls apply to standalone images and, except for the negative prompt, to video scenes. See [Image options](docs/technical-guide.md#image-options).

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

You can work with images, personas and scripts independently. Narration, editing, captions and music run inside video production. Developers can add a new provider through an adapter. See [Architecture](docs/technical-guide.md#architecture).

## Requirements and status

- **Explore the API** with Node.js 22 or later and placeholder providers.
- **Generate locally** with Docker and an NVIDIA GPU. Development hardware was a laptop with 8 GB of VRAM. See [Setup](docs/technical-guide.md#setup) for all dependencies.
- **Current output** uses animated stills. Generated footage is on the roadmap. Lip-sync is experimental. Publishing creates a package you post manually.
- **Licensing** · The code is open source under [Apache-2.0](LICENSE). Check [model licenses](#model-licenses), especially XTTS-v2 and InstantID, before commercial use.

[Setup](docs/technical-guide.md#setup) · [Your first image](docs/technical-guide.md#your-first-image) · [Run a video](docs/technical-guide.md#run-a-video) · [Known limits](#known-limits)

---

## AI implementation map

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

## Known limits

- It is built for local use. Access is controlled by two API keys, with no user accounts, no rate limit and no encryption of the connection, so do not expose the API to the internet.
- The job queue lives in memory. Pending jobs are lost when the app stops, and the API and the workers have to run in one process, which is what `npm run dev:all` does.
- The check that a face matches its persona is a placeholder that always passes.
- Automatic content checks are not implemented. Review every video before you publish it.
- Lip-sync failed about half the time during development, on CPU. That figure comes from the development notes, not from a measured test.

## Intended use

This is a general-purpose pipeline for making narrated videos on your own machine: explainers, tutorials, product demos and similar content.

- Do not use it to create sexual content of real people, or to put a real person's face or voice in content they have not agreed to.
- Use only faces and voices you have permission to use, and say that the content is AI-generated when you publish it.
- You are responsible for following the license of each model you download.

## Model licenses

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

## Roadmap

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

## About this repository

This is the public version of a project I developed in a private repository. It starts with a clean history: personal notes and third-party material that can't be redistributed were left out. Updates are published here from time to time.

Before publishing it I set the project up from zero by following the [technical guide](docs/technical-guide.md), step by step. [docs/findings.md](docs/findings.md) lists everything that was wrong, missing or unclear, and what was done about each one.

## License and credits

[Apache-2.0](LICENSE). If you use or build on it, keep the [NOTICE](NOTICE) file and link to this repository.

Built with [ComfyUI](https://github.com/comfyanonymous/ComfyUI), [SDXL](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0), [IP-Adapter](https://github.com/tencent-ailab/IP-Adapter), [InstantID](https://github.com/InstantID/InstantID), [Ollama](https://github.com/ollama/ollama), [XTTS-v2](https://huggingface.co/coqui/XTTS-v2), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Wav2Lip](https://github.com/Rudrabha/Wav2Lip) and [FFmpeg](https://ffmpeg.org/). Each keeps its own license.
