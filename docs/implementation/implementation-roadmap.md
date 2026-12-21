# Implementation Roadmap

## Overview

Implementation is broken into ten phases. Each phase delivers a working slice; phases compose end-to-end value.

## Phase Map

```mermaid
gantt
    title Implementation Phases
    dateFormat  YYYY-MM-DD
    axisFormat  %b %d
    section Foundations
    Phase 1 Documentation & Architecture :p1, 2026-05-01, 7d
    Phase 2 Core backend & data model    :p2, after p1, 10d
    Phase 3 Vendor abstraction layer      :p3, after p2, 10d
    section Generation
    Phase 4 Prompt system                 :p4, after p3, 7d
    Phase 5 Asset generation workers      :p5, after p4, 14d
    Phase 6 Video rendering pipeline      :p6, after p5, 14d
    section Operations
    Phase 7 Review & approval             :p7, after p6, 7d
    Phase 8 Scheduling & publishing       :p8, after p7, 10d
    Phase 9 Analytics & optimization      :p9, after p8, 10d
    Phase 10 Hardening & multi-persona    :p10, after p9, 14d
```

## Phase Dependencies

```mermaid
flowchart LR
    P1[1. Docs] --> P2[2. Backend & Data]
    P2 --> P3[3. Vendor Abstraction]
    P3 --> P4[4. Prompt System]
    P4 --> P5[5. Generation Workers]
    P5 --> P6[6. Video Rendering]
    P6 --> P7[7. Review Workflow]
    P7 --> P8[8. Scheduling & Publishing]
    P8 --> P9[9. Analytics & Optimization]
    P9 --> P10[10. Scaling & Hardening]
```

---

> **Status snapshot** (kept in sync with [`current-state.md`](../current-state.md)):
>
> | Phase | Status |
> |---|---|
> | P1 — Docs | ✅ Done |
> | P2 — Backend & data model | ✅ Done (hybrid persistence: 8 entities in Postgres, rest in-memory) |
> | P3 — Vendor abstraction | ✅ Done |
> | P4 — Prompt system | ✅ Done |
> | P5 — Asset generation workers | ✅ Done (caveat: `face-consistency`/identity-validation is mock 0.95) |
> | P6 — Video rendering pipeline | 🟡 Partial — composite + subtitle real; lipsync wired with Wav2Lip CPU but unstable; video-gen has no real adapter |
> | P7 — Review workflow | 🟡 Skeleton — routes exist, no real reject→regenerate or SLAs |
> | P8 — Scheduling & publishing | 🟡 Skeleton — only `manual-export` real, no platform integration |
> | P9 — Analytics & optimization | ❌ Not started — mock providers only |
> | P10 — Hardening & multi-persona | ❌ Not started |
>
> See [`current-state.md`](../current-state.md) for the per-capability inventory and known limits today.

## Phase 1 — Documentation and Architecture

- **Goal:** stable, shared mental model.
- **Deliverables:** all `/docs` content; architecture diagrams; data model; API contracts.
- **Acceptance criteria:** docs reviewed; ambiguities resolved; sample contracts present.
- **Risks:** scope creep into implementation.
- **Implementation prompt:** [01-bootstrap-project.md](prompts/01-bootstrap-project.md)

## Phase 2 — Core Backend and Data Model

- **Goal:** runnable backend with persistence and auth.
- **Deliverables:** API skeleton, DB migrations for entities in [data-model.md](../data/data-model.md), tenant + auth, basic admin endpoints.
- **Acceptance criteria:** can create/list personas, ideas, scripts (without generation yet); migrations idempotent; tests passing.
- **Risks:** schema premature lock-in — keep migrations small and additive.
- **Implementation prompt:** [02-data-model.md](prompts/02-data-model.md)

## Phase 3 — Vendor Abstraction Layer

- **Goal:** capability interfaces with mock + at least one real adapter per capability.
- **Deliverables:** capability registry, router, cost ledger hooks, contract tests, mock adapters.
- **Acceptance criteria:** swapping vendors via config requires no code change; contract tests pass; cost records persist.
- **Risks:** premature optimization on routing logic — start simple.
- **Implementation prompt:** [03-vendor-abstraction.md](prompts/03-vendor-abstraction.md)

## Phase 4 — Prompt System

- **Goal:** prompt registry, renderer, schema validation.
- **Deliverables:** `PromptTemplate` table, renderer with variable schema validation, prompt CRUD endpoints, seed templates from `/docs/prompts`.
- **Acceptance criteria:** templates versioned and pinned; renderer rejects malformed inputs; observability records template id+version per call.
- **Risks:** prompt sprawl — enforce category and lifecycle states.
- **Implementation prompt:** [04-prompt-system.md](prompts/04-prompt-system.md)

## Phase 5 — Asset Generation Workers

- **Goal:** generate ideas, scripts, images, voice for an end-to-end vertical slice.
- **Deliverables:** workers for `idea-generation`, `script-generation`, `image-generation`, `identity-validation`, `voice-generation`; identity scoring; idempotency.
- **Acceptance criteria:** an approved persona produces approved scripts and validated images/voice; cost recorded per stage.
- **Risks:** flaky vendor SDKs — wrap with adapters; record raw responses for replay.
- **Implementation prompt:** [05-generation-workers.md](prompts/05-generation-workers.md)

## Phase 6 — Video Rendering Pipeline

- **Goal:** finished short-form video.
- **Deliverables:** workers for `video-generation`, `lipsync-render`, `subtitle`, `composite-render`; timeline templates; deterministic render keys.
- **Acceptance criteria:** end-to-end run produces a finished 9:16 video with subtitles and identity validated; cost per asset within budget.
- **Risks:** GPU contention — separate queues; cap concurrency.
- **Implementation prompt:** [06-video-rendering.md](prompts/06-video-rendering.md)

## Phase 7 — Review and Approval Workflow

- **Goal:** human-in-the-loop gates with reviewer UX.
- **Deliverables:** `ReviewTask` flow, reviewer roles, approve/reject endpoints, audit log, sampling for auto-approved assets.
- **Acceptance criteria:** an asset can be reviewed, approved or rejected; rejection regenerates the failing stage; SLAs measurable.
- **Risks:** UI scope — start with a minimal API-driven view; backend first.
- **Implementation prompt:** [07-review-workflow.md](prompts/07-review-workflow.md)

## Phase 8 — Scheduling and Publishing

- **Goal:** publish approved assets to multiple platforms on a calendar.
- **Deliverables:** `PublishingSchedule`, `PublishedPost`, platform adapters with mock + at least one live, webhook handlers, retries.
- **Acceptance criteria:** an approved asset can be scheduled and published; failure modes (auth-expired, rate-limited) handled; post id persisted.
- **Risks:** platform credential handling — store references only; rotate via secrets manager.
- **Implementation prompt:** [08-scheduling-publishing.md](prompts/08-scheduling-publishing.md)

## Phase 9 — Analytics and Optimization Loop

- **Goal:** measure performance and propose improvements.
- **Deliverables:** analytics collectors, normalized snapshots, rollups, analytics-review prompt integration, experiment + variant rows.
- **Acceptance criteria:** snapshots flow on schedule; dashboards present per-persona/per-platform metrics; optimization loop produces proposals.
- **Risks:** data privacy on raw analytics — store minimal raw payloads.
- **Implementation prompt:** [09-analytics-optimization.md](prompts/09-analytics-optimization.md)

## Phase 10 — Scaling and Multi-Persona Automation

- **Goal:** production-grade hardening.
- **Deliverables:** autoscaling, GPU scheduling, multi-tenant readiness, budget circuit breakers, alerting, runbooks, contract tests across all vendors, security review.
- **Acceptance criteria:** load test at 10x current persona throughput; budgets enforced; runbooks exist for top 10 incidents.
- **Risks:** premature optimization — measure before tuning.
- **Implementation prompt:** [10-hardening-scaling.md](prompts/10-hardening-scaling.md)

## Cross-Phase Concerns

- **Security review** at the end of every phase.
- **Cost review** weekly once Phase 5 ships.
- **Compliance review** is mandatory before Phase 8 and again before scaling.
- **Test pyramid** maintained per [testing-strategy.md](../testing/testing-strategy.md).
