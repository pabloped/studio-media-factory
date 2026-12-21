# Jobs and Workers

## Overview

All long-running, network-bound, or expensive work runs as **asynchronous jobs** on named queues. Workers are stateless, horizontally scalable, and consume from a single queue per process role.

## Queue Topology

```mermaid
flowchart LR
    O[Orchestrator] --> IG[idea-generation]
    IG --> SG[script-generation]
    SG --> IM[image-generation]
    IM --> IC[identity-validation]
    IC --> VG[voice-generation]
    VG --> VID[video-generation]
    VID --> LS[lipsync-render]
    LS --> SUB[subtitle]
    SUB --> CMP[composite-render]
    CMP --> RV[review]
    RV --> PUB[publishing]
    PUB --> AN[analytics]
    AN --> OPT[optimization]
    DLQ[(dead-letter)]
    IG -. on fatal .-> DLQ
    SG -. on fatal .-> DLQ
    IM -. on fatal .-> DLQ
    VG -. on fatal .-> DLQ
    VID -. on fatal .-> DLQ
    LS -. on fatal .-> DLQ
    PUB -. on fatal .-> DLQ
```

## Worker Pools

```mermaid
flowchart TB
    subgraph CPU pools
      W1[idea/script workers]
      W2[image workers]
      W3[voice workers]
      W4[publishing workers]
      W5[analytics workers]
    end
    subgraph GPU pools
      G1[video-generation workers]
      G2[lipsync workers]
      G3[composite-render workers]
    end
```

Each worker reads only its own queue, applies per-vendor concurrency limits, and writes to DB and object storage.

## Job Lifecycle

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running : worker picks up
    running --> succeeded : success
    running --> retrying : transient/rate-limited
    retrying --> running : backoff elapsed
    running --> failed : non-retryable error
    failed --> dead_letter : attempts exhausted
    succeeded --> [*]
    dead_letter --> [*]
```

## Job Types

| Queue | Job Type | Purpose | Inputs | Outputs |
|---|---|---|---|---|
| `idea-generation` | `ideas.generate` | Produce N content ideas for a persona. | personaId, count, themes | ContentIdea[] |
| `script-generation` | `scripts.generate` | Produce script(s) from idea. | ideaId, durationTargetSec, variants | Script[] |
| `image-generation` | `images.generate` | Generate stills. | personaId, prompt, count | ImageAsset[] |
| `identity-validation` | `images.validateIdentity` | Score & optionally transfer identity. | imageAssetId | identityScore, optional transformed asset |
| `voice-generation` | `voice.synthesize` | TTS for script. | scriptId, voiceProfileId | AudioAsset |
| `video-generation` | `video.generate` | Generate base video. | scriptId or images, mode | VideoAsset |
| `lipsync-render` | `video.lipsync` | Render talking avatar. | audioId, identityRef | VideoAsset |
| `subtitle` | `subtitle.render` | Burn subtitles. | videoId | VideoAsset/SubtitleAsset |
| `composite-render` | `render.compose` | Final compositing. | timeline | VideoAsset |
| `review` | `review.dispatch` | Create review tasks per policy. | assetId, stage | ReviewTask |
| `publishing` | `publish.post` | Push to platform. | scheduleId | PublishedPost |
| `analytics` | `analytics.pull` | Pull metrics for a post. | postId | AnalyticsSnapshot |
| `optimization` | `optimize.run` | Score and propose changes. | period | proposals |

## Retry Policies

| Queue | Max Attempts | Backoff | Jitter | Notes |
|---|---|---|---|---|
| `idea-generation` | 5 | exponential 2s..2m | 25% | text-only, cheap |
| `script-generation` | 5 | exponential 2s..2m | 25% | |
| `image-generation` | 4 | exponential 5s..5m | 25% | image cost matters |
| `voice-generation` | 4 | exponential 5s..5m | 25% | |
| `video-generation` | 3 | exponential 30s..15m | 25% | very expensive |
| `lipsync-render` | 3 | exponential 30s..15m | 25% | |
| `composite-render` | 3 | exponential 10s..10m | 25% | |
| `publishing` | 6 | exponential 30s..1h | 25% | platform throttles |
| `analytics` | unlimited | linear 5m | 10% | scheduled polls |

## Dead-Letter Queue Strategy

```mermaid
flowchart LR
    Q[Active Queue] -- attempts exhausted --> DLQ[(Dead-Letter)]
    DLQ --> ALERT[Alerting]
    DLQ --> INSP[Inspector UI]
    INSP -- requeue --> Q
    INSP -- discard --> X[Discarded with reason]
```

- Each DLQ entry retains: original payload, attempt history, last error, vendor, model, cost incurred.
- DLQ growth is monitored; thresholds page on-call.
- Operators can requeue with corrected input or discard with a reason.

## Idempotency

- Every job is keyed by `(pipelineRunId, stage, attemptKey)`.
- Workers MUST tolerate duplicate delivery: write artifacts using deterministic keys, and use upserts on metadata rows.
- Vendor calls that mutate (publishing) include client-side idempotency keys when supported by the vendor.

## Idempotent Write Pattern

```mermaid
flowchart LR
    JR[Job Received] --> CH[Check existing artifact?]
    CH -- exists, complete --> RET[Return existing result]
    CH -- not exists --> CALL[Call Vendor]
    CALL --> WR[Write to object store with deterministic key]
    WR --> UP[Upsert DB row]
    UP --> EM[Emit event]
```

## Concurrency & Rate Limiting

- Each adapter declares `maxConcurrent` per process and per vendor.
- The router enforces a token-bucket limiter per `(vendor, model)`.
- GPU-heavy queues run with low per-process concurrency (1–2) and many processes.

## Job Status Lifecycle (Detailed)

| Status | Meaning |
|---|---|
| `queued` | Persisted, waiting on a worker. |
| `running` | A worker has reserved it. |
| `retrying` | Failed with transient error; will retry after backoff. |
| `succeeded` | Output persisted, downstream enqueued. |
| `failed` | Non-retryable error; no further attempts. |
| `dead_letter` | Attempts exhausted; awaiting operator action. |
| `cancelled` | Cancelled by operator before completion. |

## Failure Classification

```mermaid
flowchart TB
    E[Vendor Error] --> C{Classify}
    C -- RateLimited --> R1[Retry w/ backoff]
    C -- Transient --> R1
    C -- Validation --> F1["Fail, surface to operator"]
    C -- ContentRefused --> CMP[Route to compliance]
    C -- AuthExpired --> ALR[Alert + disable adapter]
    C -- PolicyRejected --> CMP
    C -- Fatal --> DLQ[(Dead-Letter)]
```

## Observability Per Job

Every job emits:
- Start/end timestamps, attempt index.
- Vendor + model used.
- Input size, output size.
- Cost record.
- Latency split (queue wait vs. vendor wait vs. local processing).
- Outcome (success, retry, failure, dead-letter).

These feed the dashboards described in [observability.md](observability.md).
