# System Architecture

## Overview

The platform follows a **modular, queue-driven, vendor-abstracted** architecture. The orchestrator coordinates a pipeline of asynchronous workers, each focused on one stage. External AI capabilities are accessed exclusively through the vendor abstraction layer.

## End-to-End Pipeline

```mermaid
flowchart TD
    I[Idea Generation] --> S[Script Generation]
    S --> P[Persona Selection]
    P --> IM[Image Generation]
    IM --> IC[Identity Consistency Validation]
    IC --> V[Voice Generation]
    V --> VID[Video Generation]
    VID --> LS[Lip-sync / Avatar Rendering]
    LS --> SUB[Subtitle Generation]
    SUB --> ED[Editing / Compositing]
    ED --> HR{Human Review}
    HR -- approved --> SC[Scheduling]
    HR -- rejected --> RG[Regenerate / Reject]
    SC --> PUB[Publishing]
    PUB --> AN[Analytics Collection]
    AN --> OPT[Feedback Optimization]
    OPT --> I
```

## Major Modules

| Module | Responsibility |
|---|---|
| API Gateway | Authenticated REST endpoints for operators and integrations. |
| Orchestrator | Drives the pipeline; enqueues jobs, observes state transitions, applies policy. |
| Vendor Abstraction | Uniform interfaces for LLM, image, voice, video, lip-sync, subtitle, editing, publishing, analytics, storage. |
| Job Queue | Durable, retryable async job execution (e.g. BullMQ, SQS, Cloud Tasks, RabbitMQ). |
| Workers | Stateless processes that pull jobs from named queues and call vendors. |
| Relational Store | Entities: personas, scripts, assets, jobs, schedules, posts, analytics, costs. |
| Object Storage | Media binaries: images, audio, video, renders, intermediate artifacts. |
| Review Module | Human-in-the-loop checkpoints with role-based access. |
| Publishing Module | Platform-specific posting adapters. |
| Analytics Collector | Pulls or receives metrics from publishing platforms; normalizes them. |
| Optimization Loop | Uses analytics to score formats, prompts, hooks, and schedules. |
| Cost Ledger | Records vendor cost per call; aggregates per asset, persona, tenant. |
| Compliance Module | Runs disclosure, likeness, copyright, and policy checks. |
| Admin / Operator UI | Optional UI consuming the API. |

## Responsibilities by Module

### Orchestrator
- Convert high-level requests ("produce N pieces for persona X") into job graphs.
- Persist job DAG state and emit lifecycle events.
- Enforce per-persona policy: review gates, content rules, vendor preferences.

### Vendor Abstraction
- Provide capability interfaces (LLM, image, voice, etc.).
- Provide a registry / factory that picks the right adapter per call.
- Apply routing rules (cost ceiling, quality tier, fallback chain).
- Record cost, latency, and result metadata.

### Workers
- Pure consumers of named queues.
- Idempotent, restart-safe, isolated by capability.
- Emit progress and completion events.
- Persist artifacts to object storage and metadata to the database.

### Review Module
- Surface pending review tasks.
- Capture decisions (approve/reject/edit) with reviewer identity, timestamp, comments.
- Block downstream stages until decisions are made or auto-policy applies.

### Publishing Module
- One adapter per target platform.
- Handles platform-specific media constraints, captioning, and rate limits.
- Records returned post identifiers and timestamps.

### Analytics Collector
- Pulls post-level metrics on cadence, or receives webhook callbacks.
- Normalizes into a common analytics schema (impressions, views, watch time, engagement, conversions).

### Optimization Loop
- Aggregates analytics by experiment, prompt template, persona, format, hook.
- Suggests prompt changes, schedule changes, and persona/format ranking shifts.
- Emits proposals; humans apply or auto-apply per policy.

## Data Flow

```mermaid
flowchart LR
    OP[Operator/API] --> ORCH[Orchestrator]
    ORCH --> DB[(DB)]
    ORCH --> Q[(Queue)]
    Q --> W[Workers]
    W --> VND[Vendor Adapters]
    VND --> EXT[(External Vendor APIs)]
    W --> OBJ[(Object Store)]
    W --> DB
    W --> EVT[Event Bus]
    EVT --> ORCH
    EVT --> OBS[Observability]
```

- **Inputs** are persisted before enqueuing.
- **Workers** read jobs, fetch references from DB, call vendors, write artifacts to object store, write metadata to DB, emit events.
- **Events** drive next-stage enqueue, observability, and optimization.

## Control Flow

- Submission → orchestrator validates and writes a `RenderJob` (or equivalent) row.
- Orchestrator enqueues stage 1 (idea/script).
- On stage completion, orchestrator (or worker self-chain) enqueues the next stage.
- Review-gated stages pause and create a `ReviewTask`.
- On approval, the next stage is enqueued.
- On final publish, analytics polling is scheduled.

## Async Job Orchestration

Two equally valid styles are supported:

1. **Choreography** — each worker, upon completion, enqueues the next stage based on persisted state.
2. **Orchestration** — a central orchestrator listens to events and decides the next stage.

The implementation should pick **orchestration** for clarity and centralized policy, while exposing per-stage workers as independently invocable jobs.

## Queue-Based Processing

- Each capability has its own named queue (see [jobs-and-workers](jobs-and-workers.md)).
- Long-running vendor calls run in worker processes with appropriate concurrency.
- Heavy jobs (video render) live on dedicated queues with limited parallelism and may pin to GPU pools.
- Backpressure: queue length and per-vendor rate limits are exposed as metrics.

## Storage Strategy

| Data | Store |
|---|---|
| Entities & metadata | Relational DB (PostgreSQL recommended). |
| Media binaries | Object storage (S3-compatible). |
| Cache / queue | In-memory store (Redis recommended). |
| Search / logs | Optional log/search store (e.g. OpenSearch). |
| Vector / semantic | Optional vector DB for prompt similarity / retrieval. |

Object storage paths follow a deterministic convention:
`tenants/{tenant}/personas/{persona}/{contentId}/{stage}/{filename}`

All artifacts are addressed by signed URLs.

## API Boundaries

- Public API: operator-facing REST under `/api/v1/...`.
- Internal API: worker → orchestrator events; not exposed externally.
- Webhooks: vendor and platform callbacks under `/webhooks/{vendor}` with signature validation.

## Admin / Operator Interface Assumptions

- Authenticated dashboard for personas, content queue, review tasks, analytics, costs.
- Role-based access: operator, reviewer, analyst, admin.
- All UI actions map to documented API endpoints.

## Worker Architecture

- Stateless containers; horizontal autoscaling.
- One worker image per capability (or one image, configurable role).
- Concurrency is per worker process; per-vendor concurrency is enforced via token-bucket rate limiters.
- Workers read configuration (vendor routing, budgets) from the orchestrator config service.

## Error Handling Strategy

- All vendor calls go through an adapter that classifies errors:
  - `Transient` — retryable (network, 5xx, rate limit).
  - `Validation` — input issue; surface to operator, do not retry.
  - `Policy` — vendor refused for content reasons; route to compliance handler.
  - `Fatal` — unrecoverable; mark job failed, emit alert.
- Jobs persist last error, error class, retry count, and next-attempt timestamp.

## Retry Strategy

- Exponential backoff with jitter; configurable per queue.
- Cap on attempts (default: 5).
- After cap, move to a dead-letter queue with full context.
- Vendor circuit breaker: if a vendor exceeds an error rate threshold, route to fallback for a cool-down window.

## Observability Strategy

- **Logs** — structured JSON; correlation ID per pipeline run.
- **Metrics** — queue depth, job latency, vendor latency, cost per stage, error rate.
- **Traces** — distributed tracing across orchestrator → queue → worker → vendor adapter.
- **Cost telemetry** — cost-per-asset, cost-per-persona, cost-per-platform.
- **Quality signals** — face-consistency score, rejection rate, watch-time ratio.
- **Alerting** — on dead-letter growth, vendor outages, budget breaches, review backlog.

See [observability.md](observability.md) for details.
