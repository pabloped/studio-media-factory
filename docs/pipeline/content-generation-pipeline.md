# Content Generation Pipeline

## Overview

The pipeline turns a persona + brief into finished, scheduled, published, and measured short-form content. Each stage has a clear contract: inputs, outputs, vendors used, success criteria, and review policy.

## End-to-End View

```mermaid
flowchart TD
    BR[Brief / Persona Selection] --> IG[Idea Generation]
    IG --> SG[Script Generation]
    SG --> ASR{Auto-approve script?}
    ASR -- yes --> IM[Image Generation]
    ASR -- no --> RV1[Review: Script]
    RV1 --> IM
    IM --> IDV[Identity Validation]
    IDV --> VG[Voice Generation]
    VG --> VID[Video Generation]
    VID --> LS[Lipsync / Avatar]
    LS --> SUB[Subtitling]
    SUB --> CMP[Composite / Edit]
    CMP --> CC[Compliance Checks]
    CC --> RV2{Manual review?}
    RV2 -- yes --> RVF[Review: Final]
    RV2 -- no --> SCH[Scheduling]
    RVF --> SCH
    SCH --> PUB[Publishing]
    PUB --> AN[Analytics Collection]
    AN --> OPT[Optimization]
    OPT --> BR
```

## Inputs

- Persona (active version) with: visual identity, voice profile, tone, niche, prompt defaults.
- Operator brief (optional): themes, format constraints, target duration, deliverables.
- Vendor policy and budget caps.

## Outputs

- Finished short-form video (with optional variants).
- Companion image / thumbnail / carousel.
- Caption, hashtags.
- Subtitle files.
- Provenance bundle: prompts used, vendors, models, costs, review history.
- Scheduled and/or published posts.
- Analytics snapshots over time.

## Stage Contracts

```mermaid
flowchart LR
    subgraph Idea
      I_in[persona, themes, count]
      I_out[ContentIdea[]]
    end
    subgraph Script
      S_in[idea, durationTarget]
      S_out[Script: hook+beats+cta]
    end
    subgraph Visual
      V_in[script, persona identity]
      V_out[ImageAssets, identity-validated]
    end
    subgraph Audio
      A_in[script, voice profile]
      A_out[AudioAsset]
    end
    subgraph Motion
      M_in[script or image, audio]
      M_out[VideoAsset]
    end
    subgraph Avatar
      L_in[VideoAsset/Image, AudioAsset, identity]
      L_out[Lipsynced VideoAsset]
    end
    subgraph Edit
      E_in[All assets, timeline template]
      E_out[Composited deliverable]
    end
    Idea --> Script --> Visual --> Audio --> Motion --> Avatar --> Edit
```

| Stage | Vendors | Success Criteria | Review Policy (default) |
|---|---|---|---|
| Idea | LLM | ≥ N viable ideas, no policy fails | auto-approve |
| Script | LLM | meets duration target, has hook+CTA | auto if confidence high |
| Image | Image | identity score ≥ threshold | auto if ≥0.85 |
| Identity | Face consistency | match | auto |
| Voice | Voice | matches voice profile, audible | auto |
| Video | Video | duration & aspect correct | manual sample |
| Lipsync | Lipsync | sync delta ≤ threshold | manual on low score |
| Subtitle | Subtitle | transcript accuracy | auto |
| Composite | Editing | runs end-to-end | manual on first time |
| Compliance | Internal | all checks pass | block if fail |
| Publishing | Platform | post id returned | n/a |

## Batch Generation

Operators submit a single brief that generates many deliverables.

```mermaid
flowchart LR
    OP[POST /render-jobs batch] --> ORCH[Orchestrator]
    ORCH --> GEN[Generate N idea-script pairs]
    GEN --> FANOUT[Fan-out per pair]
    FANOUT --> SUB1[Sub-pipeline 1]
    FANOUT --> SUB2[Sub-pipeline 2]
    FANOUT --> SUBN[Sub-pipeline N]
    SUB1 & SUB2 & SUBN --> AGG[Aggregate Status]
    AGG --> CAL[Schedule into Calendar]
```

- Each sub-pipeline is independent and survives sibling failures.
- Aggregate status is exposed via `GET /render-jobs/{batchId}`.

## Persona Consistency

```mermaid
flowchart TB
    PV[PersonaVersion] --> PD[Prompt Defaults]
    PV --> VI[VisualIdentity refs + descriptors]
    PV --> VPR[VoiceProfile id]
    PD --> S[Script Generation]
    VI --> IM[Image Generation]
    VI --> ID[Identity Validation]
    VI --> LS[Lipsync]
    VPR --> VG[Voice Generation]
    VPR --> LS
```

- Visual descriptors are injected into image prompts.
- Reference images are passed to identity-aware adapters.
- Identity validator scores every still and every keyframe of generated video.
- Voice profile id flows through TTS and lipsync.

## Prompt Templates

Each stage uses a versioned, parameterized template stored in the prompt registry. See [prompt-system.md](../prompts/prompt-system.md). Variables are bound at runtime from the persona, brief, and prior-stage outputs.

## Human Review Gates

```mermaid
flowchart LR
    A[Asset Ready] --> P{Persona policy}
    P -- auto --> SK[Skip review]
    P -- manual --> Q[Enqueue ReviewTask]
    Q --> H[Reviewer UI]
    H -- approve --> NEXT[Next Stage]
    H -- reject --> RG[Regenerate or kill]
```

- Per-persona policy declares which stages require manual review.
- Reviewer dashboards expose the asset, prompt, and prior history.
- Decisions are recorded with reviewer id, timestamp, and reason.

## Automated QA Checks

Before any human review or publishing:

- **Identity score** (image/video) above threshold.
- **Lip-sync score** (when applicable) above threshold.
- **Audio clipping** check (peak/RMS).
- **Subtitle coverage** (≥ X% of speech).
- **Duration window** (within target ± tolerance).
- **Aspect ratio** matches deliverable spec.
- **Compliance checks** (disclosure, likeness, copyright, policy).

## Publishing Calendar

```mermaid
gantt
    title Persona Publishing Calendar (illustrative)
    dateFormat  YYYY-MM-DD HH:mm
    axisFormat  %m-%d %H:%M
    section Persona A
    Short A1 :a1, 2026-05-01 09:00, 1h
    Short A2 :a2, 2026-05-01 14:00, 1h
    Short A3 :a3, 2026-05-02 09:00, 1h
    section Persona B
    Short B1 :b1, 2026-05-01 11:00, 1h
    Short B2 :b2, 2026-05-02 11:00, 1h
```

- Calendars are derived from per-persona cadence rules and post-time heuristics.
- Slots are reserved at script-approval time and confirmed at compositing time.

## Feedback Loop

```mermaid
flowchart LR
    PUB[Published Posts] --> AN[Analytics Snapshots]
    AN --> AGG[Aggregate by hook/format/length/schedule]
    AGG --> SC[Score variants]
    SC --> EX[Update Experiments]
    EX --> PROP[Proposals: prompt/format/schedule changes]
    PROP --> APP[Apply per policy]
    APP --> NEXT[Next batches use updated params]
```

- Analytics are normalized across platforms.
- Variants are scored on a configurable objective (e.g. retention, conversions).
- Winning variants are promoted; losing variants are de-weighted.
- Prompt updates are versioned; rollback is supported.
