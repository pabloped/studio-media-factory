# Scalability

> **Status.** This page describes the target design. So far the project has
> only been run on one computer, as a single process with the queue in
> memory. Running more workers or more machines has not been tested. See
> [current-state.md](../current-state.md) for what is built today.

## Overview

The platform is designed to scale from one persona producing a few videos a week to many personas producing many videos a day, on shared infrastructure. Scaling is achieved through statelessness, queue-based decoupling, vendor routing, and multi-tenant isolation.

## From 1 Persona to N Personas

```mermaid
flowchart LR
    subgraph 1 Persona
      P1[Persona]
    end
    subgraph N Personas
      P2a[Persona]
      P2b[Persona]
      P2c[Persona]
      P2d[Persona]
      P2n[Persona ...]
    end
    SH[Shared Infra: API, Queues, Workers, Vendors]
    P1 --> SH
    P2a --> SH
    P2b --> SH
    P2c --> SH
    P2d --> SH
    P2n --> SH
```

- No per-persona deployment.
- Persona-level state lives in the database; pipelines are parameterized.
- Per-persona budgets and review policies are configurable.

## Shared Infrastructure

```mermaid
flowchart TB
    API[API Gateway]
    ORCH[Orchestrator]
    Q[(Queues)]
    DB[(Relational DB)]
    OBJ[(Object Store)]
    OBS[Observability]
    SEC[Secrets Manager]
    W1[CPU Worker Pool]
    W2[GPU Worker Pool]
    API --> ORCH
    ORCH --> Q
    Q --> W1
    Q --> W2
    W1 & W2 --> DB
    W1 & W2 --> OBJ
    W1 & W2 --> SEC
    W1 & W2 --> OBS
```

- All components are stateless aside from DB, queue, and object store.
- Horizontal autoscaling on API, orchestrator, and workers.
- Vertical separation between CPU and GPU pools.

## Reusable Templates

```mermaid
flowchart LR
    PT[Prompt Templates] --> R[Renderer]
    BR[Brief Templates] --> R
    TL[Timeline Templates] --> ED[Editor]
    SC[Schedule Templates] --> CAL[Calendar]
    R --> WS[Worker Stages]
    ED --> WS
    CAL --> WS
```

- Templates are first-class entities; new personas reuse existing templates rather than inventing new ones.

## Batch Generation

- A single brief produces N pipeline runs.
- Workers pull independently; sibling failures do not block siblings.
- Aggregated status is exposed at the batch level.

## Vendor Routing for Scale

```mermaid
flowchart LR
    R[Capability Router] --> H[Health Check]
    R --> Q[Queue Depth per Vendor]
    R --> C[Cost Estimate]
    R --> T[Tier Required]
    H & Q & C & T --> P[Pick Vendor]
    P --> A[Adapter call]
```

- The router avoids hot-spotting a single vendor.
- Per-vendor token-bucket limiters prevent rate-limit cascades.
- Burst spikes are absorbed by queues, not by retry storms.

## Cost Control at Scale

```mermaid
flowchart LR
    CR[Cost Records] --> AG[Aggregator]
    AG --> B[Budgets per persona/tenant]
    B --> CB[Circuit Breakers]
    CB -- breach --> PAUSE[Pause persona / lower tier]
    AG --> ALERT[Alerts at 80/90/100%]
```

- Hard caps stop work when budgets are exceeded.
- Soft caps lower vendor tier and reduce variant counts.
- The optimization loop reallocates spend toward winners.

## Rate-Limit Handling

- Each adapter exposes its rate limit to the router.
- The router holds a leaky-bucket per `(vendor, model)`.
- On `RateLimited`, the worker re-queues with backoff and jitter.
- Vendor-side `Retry-After` headers are honored.

## GPU Scheduling

```mermaid
flowchart LR
    Q[GPU Queues] --> SCH[GPU Scheduler]
    SCH --> N1[GPU Node 1]
    SCH --> N2[GPU Node 2]
    SCH --> Nn[GPU Node N]
    SCH --> H[Health/utilization]
    H --> SCH
```

- GPU jobs are sticky to queues with limited per-worker concurrency.
- Long jobs are fronted by a "preview" queue with quick previews to filter early failures.
- Off-hours batch mode runs cost-efficient bulk renders.

## Multi-Tenant Architecture Option

```mermaid
flowchart TB
    subgraph Single Tenant
      ST_API[API] --> ST_DB[(DB)]
      ST_API --> ST_Q[(Queues)]
    end
    subgraph Pooled Multi-Tenant
      MT_API[API] --> MT_DB[(Shared DB w/ tenant_id)]
      MT_API --> MT_Q[(Shared queues w/ tenant_id)]
    end
    subgraph Siloed Multi-Tenant
      SI_API[API] --> SI_DB1[(DB tenant A)]
      SI_API --> SI_DB2[(DB tenant B)]
      SI_API --> SI_Q[(Per-tenant queues)]
    end
```

- **Pooled** is the default: shared DB and queues with `tenantId` scoping.
- **Siloed** is offered for enterprise tenants with stricter isolation requirements.

## Content Calendar Scaling

- Scheduling slots are computed per persona using cadence rules and platform best-time heuristics.
- A scheduler service rebalances slots when capacity (review queue, render queue, vendor caps) is constrained.
- Calendars are exposed via API and a UI for operator overrides.

## Review Queue Scaling

```mermaid
flowchart LR
    A[Assets] --> RP[Review Policy]
    RP -- auto --> NEXT[Next Stage]
    RP -- manual --> RQ[(Review Queue)]
    RQ --> RV1[Reviewer 1]
    RQ --> RV2[Reviewer 2]
    RQ --> RVn[Reviewer N]
    RV1 & RV2 & RVn --> DEC[Decisions]
```

- Reviewer pools are tenant-scoped with skills (e.g. language, niche).
- SLAs per stage; breach alerts page operators.
- Quality sampling: a percentage of "auto-approved" assets are still sampled by reviewers to recalibrate auto-thresholds.

## Capacity Planning Knobs

| Knob | Effect |
|---|---|
| Worker count per queue | Throughput per stage. |
| Per-vendor concurrency | Vendor-side rate-limit headroom. |
| Quality tier | Cost vs. perceived quality. |
| Variant count | Coverage vs. cost. |
| Review threshold | Auto vs. manual ratio. |
| Cadence per persona | Output rate per persona. |
| Review SLA | Time-to-publish vs. reviewer load. |
