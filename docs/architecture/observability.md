# Observability

## Overview

Every layer emits structured signals: logs, metrics, traces, and cost telemetry. Operators must be able to answer: "Where is this asset, why did it fail, what did it cost, and what's it doing?" within minutes.

## Signal Map

```mermaid
flowchart TB
    subgraph Sources
      API[API]
      ORCH[Orchestrator]
      W[Workers]
      ROUTER[Vendor Router]
      ADAPTER[Adapters]
      PUB[Publishing]
    end
    subgraph Signals
      L[Logs]
      M[Metrics]
      T[Traces]
      C[Cost]
      Q[Quality]
    end
    Sources --> L
    Sources --> M
    Sources --> T
    ROUTER --> C
    W --> Q
    PUB --> Q
```

## Logs

- **Format:** JSON, single line.
- **Required fields:** `time`, `level`, `service`, `correlationId`, `tenantId`, `personaId?`, `pipelineRunId?`, `stage?`, `vendor?`, `model?`, `event`.
- **Levels:** `debug`, `info`, `warn`, `error`.
- **Correlation:** `correlationId` is created at API ingress, propagated via job payloads, and emitted by every worker and adapter call.
- **Sensitive data:** never log raw prompts, raw images, raw audio, or secrets. Log hashes and lengths.

## Metrics

```mermaid
flowchart LR
    Q[Queue Depth] --> D[Dashboards]
    L[Latency p50/p95/p99] --> D
    R[Retry Rate] --> D
    F[Failure Rate] --> D
    DLQ[DLQ Size] --> D
    VL[Vendor Latency] --> D
    VR[Vendor Error Rate] --> D
    CR[Cost / Asset] --> D
    PB[Publish Success] --> D
    AS[Asset Quality Score] --> D
```

| Metric | Type | Labels |
|---|---|---|
| `queue_depth` | gauge | queue |
| `job_latency_ms` | histogram | queue, stage, status |
| `job_retry_count` | counter | queue, stage, errorClass |
| `job_failure_total` | counter | queue, stage, errorClass |
| `dlq_size` | gauge | queue |
| `vendor_call_latency_ms` | histogram | capability, vendor, model, status |
| `vendor_call_error_total` | counter | capability, vendor, errorClass |
| `cost_usd_total` | counter | tenant, persona, capability, vendor |
| `publish_success_total` | counter | platform, account |
| `publish_failure_total` | counter | platform, account, errorClass |
| `identity_score` | histogram | persona, stage |
| `lipsync_score` | histogram | persona |
| `review_backlog_size` | gauge | tenant, stage |
| `review_decision_latency_ms` | histogram | tenant, stage |

## Traces

- Distributed tracing across `API → Orchestrator → Queue → Worker → Router → Adapter → Vendor`.
- Spans annotated with: `templateName`, `templateVersion`, `vendor`, `model`, `cost`, `tokensIn`, `tokensOut`, `errorClass`.
- Sampling: 100% for failed pipeline runs; tail-sampled to 10% for successful.

## Trace Layout

```mermaid
sequenceDiagram
    participant API
    participant ORCH as Orchestrator
    participant Q as Queue
    participant W as Worker
    participant R as Router
    participant A as Adapter
    API->>ORCH: span:create_run
    ORCH->>Q: span:enqueue
    Q->>W: span:dequeue
    W->>R: span:capability_call
    R->>A: span:adapter_call
    A->>A: span:vendor_request
    A-->>R: span end
    R-->>W: span end
    W-->>ORCH: span end
    ORCH-->>API: response
```

## Cost Tracking

```mermaid
flowchart LR
    A[Adapter Call] --> CR[CostRecord]
    CR --> AGG[Aggregator]
    AGG --> PA[Per Asset]
    AGG --> PP[Per Persona]
    AGG --> PT[Per Tenant]
    AGG --> PC[Per Capability]
    PA & PP & PT & PC --> DASH[Dashboards]
    AGG --> ALERT[Budget Alerts]
```

- Every call writes a `CostRecord` (success or failure).
- Aggregations are precomputed (materialized views or scheduled jobs).
- Alert thresholds at 80%, 90%, 100% of budget.

## Vendor Error Reporting

- Adapter errors classify into the canonical taxonomy.
- Per-vendor health is exposed: `error_rate_5m`, `latency_p95_5m`, `last_success_at`.
- The router reads health and may degrade or fall back automatically.
- Operator dashboard shows vendor-by-vendor status with last-N error samples (sanitized).

## Job Failure Monitoring

- DLQ items are paged when growth crosses a threshold.
- Each DLQ item retains: payload, attempts, error history, vendor used, cost incurred so far.
- Operator can requeue or discard with reason.

## Asset Quality Metrics

| Signal | Source | Use |
|---|---|---|
| `identityScore` | Face consistency provider | Reject below threshold; track drift. |
| `lipsyncScore` | Lipsync adapter | Reject below threshold. |
| `audioPeak/RMS` | Local check | Reject clipping/silence. |
| `subtitleCoverage` | Subtitle pipeline | Coverage below threshold blocks composite. |
| `reviewerOutcome` | Reviewer | Calibrate auto-approve thresholds. |

## Publishing Success Metrics

- Per platform: success/failure rate, retry rate, time-to-publish.
- Per account: token health, recent rejections.
- Per tenant: SLA adherence (scheduled-vs-published gap).

## Conversion Metrics

```mermaid
flowchart LR
    POST[Published Post] --> CLICK[Clicks]
    CLICK --> CONV[Conversions]
    CONV --> REV[Revenue]
    REV --> ATR[Attribution by variant/persona/platform]
    ATR --> OPT[Optimization Loop]
```

- Funnels emit events; events join with posts via tracked links.
- Aggregations expose CAC/LTV per persona and per variant.

## Alerting Catalog

| Alert | Condition | Severity |
|---|---|---|
| DLQ growth | size > N over Y minutes | high |
| Vendor outage | error rate > 25% over 5 min | high |
| Budget breach | tenant or persona > 100% | high |
| Review backlog | size > N | medium |
| Auth expired | publishing account flagged | medium |
| Identity-deny-list match | any post-generation match | high |
| Compliance fail rate | > 10% over 1h | high |

## Dashboards (Recommended)

- **Pipeline health** — queues, latencies, failures.
- **Vendor health** — per-vendor latency, error rate, cost.
- **Persona scoreboard** — performance per persona/period.
- **Cost** — per tenant/persona/capability with budgets.
- **Review** — backlog, SLA, reviewer throughput.
- **Publishing** — success/failure per platform.
