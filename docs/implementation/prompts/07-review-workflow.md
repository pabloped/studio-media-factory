# Implementation Prompt — Phase 7: Review and Approval Workflow

## Context

You will implement human-in-the-loop review with role-based access, audit, and policy-driven gates.

Before coding, read:

- `/docs/pipeline/content-generation-pipeline.md` (Human Review Gates)
- `/docs/api/api-design.md` (Review endpoints)
- `/docs/compliance/compliance-and-platform-risk.md`

## Goal

Make review tasks first-class: created automatically per persona policy, listed for the right reviewer, decided with audit, and unblocking the pipeline on approval.

## Constraints

- Review policy lives on `Persona.reviewPolicy` per stage.
- A reviewer can only see assets within their tenant and assigned scope.
- Decisions are immutable; revisions create new tasks.
- Sampling: a configurable percentage of auto-approved assets generate "shadow" review tasks for QA without blocking the pipeline.
- Reject-with-regenerate re-enqueues the failing stage; reject-with-kill marks the asset `rejected` and stops the run.

## Files to Create

- `/services/api/src/modules/reviews/` — endpoints + policy engine.
- `/services/api/src/modules/reviews/policy.ts` — evaluates `reviewPolicy` per stage.
- `/services/worker/src/workers/review-dispatcher.ts` — creates review tasks.
- `/services/api/test/integration/reviews.test.ts`.

## Files to Modify

- Orchestrator: pause stage transitions on `pending` reviews.
- Workers: emit `asset.ready_for_review` when applicable.
- Audit log: extend to capture reviewer decisions.

## Expected Behavior

- After image generation with identity score below threshold, a review task is created automatically.
- Reviewer approves → next stage enqueued. Reviewer rejects → re-enqueue or kill per body.
- Sampled "shadow" review tasks complete asynchronously and feed reviewer-quality metrics.
- All decisions are audit-logged with reviewer id, timestamp, reason.

## Acceptance Criteria

- An approved asset progresses; a rejected asset does not.
- Audit log contains every decision with full context.
- Reviewer SLAs measurable per stage and reviewer.
- Cross-tenant access returns 404.

## Testing Requirements

- Policy engine unit tests.
- API integration tests for approve/reject/regenerate.
- Audit log test ensuring no decision is silently dropped.
- Sampling test confirming shadow tasks do not gate publication.

## What NOT to Do

- Do not let an unapproved asset progress to scheduling/publishing.
- Do not allow editing of decisions; create a new task instead.
- Do not auto-approve compliance `fail` regardless of policy.
- Do not surface other tenants' tasks even to admins by default.
