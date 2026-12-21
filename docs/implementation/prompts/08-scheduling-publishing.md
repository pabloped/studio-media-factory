# Implementation Prompt — Phase 8: Scheduling and Publishing

## Context

You will implement scheduling, publishing, and webhook handling so approved assets are posted to multiple platforms on a calendar.

Before coding, read:

- `/docs/api/api-design.md` (Scheduling, Publishing)
- `/docs/architecture/vendor-abstraction.md` (PublishingProvider)
- `/docs/compliance/compliance-and-platform-risk.md`

## Goal

Schedule approved assets, publish them at the right time to the right account on the right platform via the `PublishingProvider` abstraction, and persist platform responses.

## Queues to Implement

- `publishing` → `publish.post`

## Constraints

- A `PublishingSchedule` row is required to publish; manual publish creates one synchronously.
- Caption + hashtag generation happens before scheduling unless overridden.
- Publishing adapters must respect platform-specific media constraints (aspect, length, codec).
- Failed publishes with `AuthExpired` mark the account `auth_expired` and alert; no retries until reauthorized.
- Idempotency keys are included where supported.

## Files to Create

- `/services/api/src/modules/scheduling/`
- `/services/worker/src/workers/publish.ts`
- `/services/api/src/modules/webhooks/` — inbound webhook handlers per platform.
- `/packages/adapters/{platform}/` — at least mock + one live publishing adapter.
- `/services/api/test/integration/publishing.test.ts`.

## Files to Modify

- Orchestrator: on review approval, call caption/hashtag prompt and create a default schedule per persona cadence.
- Cost ledger: add per-publish overhead tracking (any vendor cost from caption/hashtag generation included).

## Expected Behavior

- A scheduled post fires at `scheduledFor`; if the worker missed the window by under a configurable grace, it still publishes.
- A successful publish writes a `PublishedPost` with `platformPostId` and `permalink`.
- Failed publishes retry per policy; `AuthExpired` short-circuits to alerting.
- Webhooks update statuses and add `AnalyticsSnapshot` rows when payloads include metrics.

## Acceptance Criteria

- An approved asset reaches a `published` state on at least one mock and one live adapter.
- Auth expiry handling does not retry-loop.
- Calendar API returns scheduled and published items in a unified view.
- Idempotent publish: re-running the same scheduleId does not create duplicate posts.

## Testing Requirements

- Adapter contract tests for publishing.
- Scheduler timing tests (within grace, beyond grace).
- Webhook signature validation test.
- Integration test for end-to-end publish with mock adapter.

## What NOT to Do

- Do not store platform credentials in plaintext or in the DB.
- Do not bypass per-platform compliance checks.
- Do not auto-republish on failure without operator action when classified `PolicyRejected`.
- Do not implement client-side scheduling logic — server-side only.
