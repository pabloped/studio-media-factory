# Studio Media Factory — Design documentation

> These documents describe the full design, including parts that are not built yet.
> For what works today, read [current-state.md](current-state.md) and the root [README](../README.md).

## Purpose

This system is a **vendor-agnostic AI media generation platform** that automates the production of short-form video content at scale. It coordinates multiple AI providers (LLM, image, voice, video, lip-sync, editing, publishing, analytics) behind a uniform interface so that operators can produce, review, schedule, publish, and optimize many pieces of content per day across many personas.

The platform is **generic**: it is not bound to a single brand, niche, persona, or campaign. It can be configured to operate one persona or hundreds, in any niche permitted by applicable platform policies.

## Problem It Solves

Producing AI-driven short-form video at scale is currently fragmented: each vendor has a different API, output format, latency profile, failure mode, and cost model. Building a reliable production pipeline requires:

- Vendor abstraction so providers can be swapped without rewriting business logic.
- A consistent data model for personas, assets, jobs, and analytics.
- A queue-based, asynchronous job system tolerant to long-running and failure-prone external calls.
- Persona/identity consistency across image, voice, and video.
- Human review gates where automation is not yet trustworthy.
- Cost tracking per asset, per persona, and per channel.
- A feedback loop that turns analytics into prompt and strategy improvements.

This platform addresses all of the above as a single, coherent system.

## Core Capabilities

| Capability | Description |
|---|---|
| Persona management | Create and version AI personas with visual identity, voice profile, and tone of voice. |
| Idea generation | Generate batches of content ideas tailored to a persona and niche. |
| Script generation | Produce short-form video scripts with hooks, beats, and call-to-action. |
| Image generation | Generate persona-consistent stills via interchangeable image providers. |
| Identity consistency | Enforce face/visual consistency across generations. |
| Voice generation | Synthesize voiceovers in a persona-specific voice. |
| Video generation | Produce video clips from prompts, images, or storyboards. |
| Lip-sync / avatar | Render speaking-avatar videos aligned to generated audio. |
| Subtitling | Auto-generate burned-in or sidecar subtitles. |
| Editing / compositing | Combine assets into finished short-form deliverables. |
| Human review | Configurable approval checkpoints prior to publishing. |
| Scheduling | Plan multi-platform posting calendars per persona. |
| Publishing | Push assets to multiple platforms via vendor abstractions. |
| Analytics | Collect performance data and normalize it across platforms. |
| Optimization loop | Use analytics to refine prompts, formats, and schedules. |
| Cost tracking | Track spend per call, asset, persona, channel, and tenant. |
| Multi-persona scaling | Operate many personas in parallel on shared infrastructure. |

## Main Users / Operators

- **Platform operator** — runs the system, manages tenants, vendors, costs.
- **Persona owner / producer** — defines personas, briefs, and content strategy.
- **Reviewer** — approves or rejects assets at human-in-the-loop gates.
- **Analyst** — reviews performance and tunes the optimization loop.
- **Developer / integrator** — adds new vendor adapters or extends modules.

## Expected Outputs

- Short-form videos (vertical, 9:16) suitable for short-video platforms.
- Optional horizontal/square variants for additional channels.
- Static images, carousels, and thumbnails.
- Captions, hashtags, and post copy.
- Subtitle files (SRT/VTT) and burned-in captioned videos.
- Per-asset metadata (provenance, vendor, cost, prompts, review state).
- Analytics snapshots (per post, per persona, per platform, per period).

## Supported Content Types

- Short-form vertical video (9:16).
- Talking-avatar / lip-synced video.
- Image-only posts and carousels.
- Hybrid posts (image + caption + hashtags + scheduled publication).
- Long-form variants are supported but not the primary focus.

## High-Level Architecture Summary

```mermaid
flowchart LR
    A[Operator / API] --> B[Orchestrator]
    B --> Q[(Job Queues)]
    Q --> W1[LLM Workers]
    Q --> W2[Image Workers]
    Q --> W3[Voice Workers]
    Q --> W4[Video Workers]
    Q --> W5[Render Workers]
    Q --> W6[Publish Workers]
    W1 & W2 & W3 & W4 & W5 --> S[(Object Storage)]
    W1 & W2 & W3 & W4 & W5 & W6 --> DB[(Relational DB)]
    W6 --> P[Platforms]
    P --> AN[Analytics Collector]
    AN --> DB
    DB --> OPT[Optimization Loop]
    OPT --> B
```

The platform is composed of:

- An **API / orchestrator** that exposes operator-facing endpoints.
- A **vendor abstraction layer** with pluggable providers per capability.
- A **job queue** (e.g. Redis-backed or equivalent) and **stateless workers**.
- A **relational database** for entities and a **blob/object store** for media.
- A **review module** for human-in-the-loop gates.
- A **publishing module** with platform-specific adapters.
- An **analytics collector** and **optimization loop**.

## Key Design Principles

- **Vendor-agnostic** — every external capability is behind an interface; vendors are configured, not coded in.
- **Modular** — modules are independently deployable and replaceable.
- **Scalable** — stateless workers, queue-based throughput, multi-tenant friendly.
- **Automatable** — every operation is reachable via API and emits events.
- **Auditable** — every asset records provenance: prompts, vendor, cost, reviewer.
- **Human-in-the-loop where needed** — review gates are configurable per persona, content type, and risk class.
- **Cost-aware** — every external call records cost; budgets and circuit breakers are first-class.
- **Compliance-aware** — disclosure, likeness, copyright, and platform-policy checks are part of the pipeline, not afterthoughts.

## Documentation Map

- **[Current state](current-state.md)** — what is wired, tested, and producing output **right now**. Start here if you want to know what works today vs. what's still on the roadmap.
- **[Technical guide](technical-guide.md)** — setup, your first image, running a video, containers and architecture.
- [Architecture](architecture/system-architecture.md)
- [Vendor Abstraction](architecture/vendor-abstraction.md)
- [Jobs and Workers](architecture/jobs-and-workers.md)
- [Scalability](architecture/scalability.md)
- [Observability](architecture/observability.md)
- [Data Model](data/data-model.md)
- [API Design](api/api-design.md)
- [Content Pipeline](pipeline/content-generation-pipeline.md)
- [Prompt System](prompts/prompt-system.md)
- [Compliance](compliance/compliance-and-platform-risk.md)
- [Implementation Roadmap](implementation/implementation-roadmap.md) — full plan; see `current-state.md` for what is actually done.
- **[Quality Improvements Plan](implementation/quality-improvements.md)** — next-up: motion (Ken Burns + xfade), background music, LLM-elaborated image prompts, TikTok-style captions (whisper.cpp), voice post-process, img2img refinement. Six independent sprints, $0/video, ~6 days total.
- [Environment Variables](configuration/environment-variables.md)
- [Tests](testing/README.md): how to run them and what they cover today
- [Testing Strategy](testing/testing-strategy.md)
- [JSON Contracts](contracts/)
- [Setup Guides](setup/)
  - [Postgres persistence](setup/postgres-persistence.md)
  - [Sandboxed ComfyUI with Docker](setup/sandboxed-comfyui-with-docker.md)
  - [Local image generation with ComfyUI (native)](setup/local-image-generation-comfyui.md)
  - [Improving image generation quality](setup/improving-image-generation-quality.md) — full identity stack catalog (InstantID, FaceDetailer, Hi-res Fix, LoRA)
  - [Local voice generation (XTTS-v2)](setup/local-voice-xtts.md)
  - [Local LLM (Ollama)](setup/local-llm-ollama.md) — replaces mock LLM for idea + script generation
  - [Local lipsync (Wav2Lip)](setup/local-lipsync-wav2lip.md) — talking-head stage; CPU-mode, currently best-effort (unstable but doesn't block pipeline)
