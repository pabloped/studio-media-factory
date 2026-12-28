# Setup Guides

Operational guides for getting the platform running locally and integrating
external tools. Different from `/docs/configuration/` (which lists env
variables) and `/docs/architecture/` (which describes design); this folder
documents **the manual procedures** an operator runs once.

## Persistence

| Guide | When to use |
|---|---|
| [Postgres persistence](postgres-persistence.md) | Make state survive suite restarts (personas, identities, voice profiles, assets). Hybrid model — Postgres for the MVP slice, in-memory for the rest. |

## Image generation (ComfyUI stack)

| Guide | When to use |
|---|---|
| [Sandboxed ComfyUI with Docker](sandboxed-comfyui-with-docker.md) | Recommended path. ComfyUI in an isolated container with GPU passthrough — safe to install custom nodes and experiment with models. |
| [Local image generation with ComfyUI (native)](local-image-generation-comfyui.md) | Lighter alternative: ComfyUI native under a dedicated WSL2 user. Slightly faster, only safe with core (no custom nodes) + trusted `.safetensors`. |
| [Improving image generation quality](improving-image-generation-quality.md) | Catalog of quality knobs: SDXL refiner, LoRA, IPAdapter, InstantID, FaceDetailer, Hi-res Fix. Each is independent with trade-offs and install steps. |

## Voice generation

| Guide | When to use |
|---|---|
| [Local voice generation (XTTS-v2)](local-voice-xtts.md) | Zero-shot voice cloning local. Persona has its own cloned voice; one 10-30 s WAV sample is enough. License caveat: weights are non-commercial — guide covers the swap to Piper / ElevenLabs for prod. |

## LLM (idea + script generation)

| Guide | When to use |
|---|---|
| [Hosted LLM (Claude API)](hosted-llm-claude.md) | Optional and paid. A stronger model for the agent, or for ideas and scripts. Off by default; the prompts leave your machine. |
| [Local LLM (Ollama)](local-llm-ollama.md) | Run idea + script generation with a real LLM on the host (default `llama3.2:3b`, ~2 GB). Replaces the mock LLM that returns placeholder text. Single biggest jump in audio coherence. |

## Lipsync (talking-head)

| Guide | When to use |
|---|---|
| [Local lipsync (Wav2Lip)](local-lipsync-wav2lip.md) | Image + audio → mp4 of the persona's face talking. Wav2Lip in a CPU-mode container; ~30–90 s per 5 s clip. License caveat: weights are non-commercial — guide covers the swap to D-ID / HeyGen / MuseTalk. **Currently unstable on CPU**; works as a best-effort stage that doesn't block the rest of the pipeline. |

## Captions and music

These two have no guide in this folder. Their README is the guide.

| Guide | When to use |
|---|---|
| [Word-by-word captions (whisper.cpp)](../../infra/whisper/README.md) | Captions that light up each word as it is spoken. whisper.cpp in a CPU-mode container; the default model is English only. |
| [Background music library](../../infra/music/README.md) | Mix one of your own tagged tracks under the voice, picked by the `musicMood` of each video. |

## Agent and AI assistants

| Guide | When to use |
|---|---|
| [The agent](agent.md) | Give a goal in plain words and let a model do the work with the tools of the app, inside the app, within limits of steps, cost and time. |
| [MCP server](mcp-server.md) | Let an AI assistant make images and videos through tools, with three levels of autonomy. Works with any client that speaks MCP; the server holds the operator key only. |

## Conventions

If you add a new guide:

- Drop it under `docs/setup/<topic>.md`.
- Add an entry above with a one-line "when to use" hint.
- Cross-link from the root [`README.md`](../../README.md) Quick Start
  section if it's part of the canonical local setup path.
- If the guide describes a Docker container, also add an
  `infra/<topic>/README.md` as the per-component operational quick-ref
  (start/stop/logs commands).
