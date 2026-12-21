# Implementation Prompt — Phase 10: Hardening, Scaling, and Multi-Persona Operations

## Context

You will harden the platform for production: autoscaling, cost circuit breakers, multi-tenant readiness, observability, and incident runbooks.

Before coding, read:

- `/docs/architecture/scalability.md`
- `/docs/architecture/observability.md`
- `/docs/compliance/compliance-and-platform-risk.md`
- `/docs/testing/testing-strategy.md`

## Goal

Reach a state where many personas can run in parallel safely, with budgets enforced, observability complete, and incidents documented.

## Constraints

- All workers autoscale by queue depth and latency SLOs.
- GPU pools are isolated; CPU pools scale independently.
- Budgets enforce per-asset, per-persona-daily, per-tenant-monthly caps with circuit breakers.
- Alerting covers DLQ growth, vendor outages, budget breaches, review backlog, publishing auth expiry.
- Multi-tenant pooled deployment is the default; siloed deployment is a documented option.

## Files to Create

- `/infra/k8s/` (or equivalent) — manifests for autoscaling.
- `/services/worker/src/lib/budget-guard.ts` — pre-call budget gate.
- `/services/api/src/modules/budgets/`
- `/observability/dashboards/` — exported dashboard JSON.
- `/runbooks/` — ten incident runbooks (DLQ growth, vendor outage, budget breach, review backlog, auth expired, ID-deny-list breach, etc.).

## Files to Modify

- Router: consult `BudgetGuard` before each call.
- Orchestrator: pause personas exceeding budget; emit alerts.
- API: budget endpoints return live utilization.

## Expected Behavior

- Synthetic load test at 10x prior throughput sustains within SLO.
- A persona approaching budget at 80%/90% triggers warnings and at 100% pauses.
- Vendor outage opens circuit; fallback is used until cool-down elapses.
- Multi-tenant load test shows tenant isolation under contention.

## Acceptance Criteria

- SLOs documented and met under load test (latency, error rate, success rate).
- All ten runbooks have a clear owner and validated steps.
- Security review completed; secrets all in secret manager.
- A dashboard view exists for: throughput, cost per persona, vendor health, review backlog, publishing success.

## Testing Requirements

- Load tests with synthetic personas.
- Chaos tests: kill workers, simulate vendor 5xx, simulate DLQ growth.
- Budget guard unit + integration tests.
- Runbook walk-through (manual exercise) once per runbook.

## What NOT to Do

- Do not add features in this phase.
- Do not bypass budget guards "temporarily."
- Do not store secrets in env vars in production manifests — use the secret manager.
- Do not skip the security review.
