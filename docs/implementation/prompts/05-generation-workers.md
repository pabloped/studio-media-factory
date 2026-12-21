# Implementation Prompt — Phase 5: Asset Generation Workers

## Context

You will wire generation workers for ideas, scripts, images, identity validation, and voice. This is the first end-to-end vertical slice.

Before coding, read:

- `/docs/architecture/jobs-and-workers.md`
- `/docs/pipeline/content-generation-pipeline.md`
- `/docs/prompts/*-prompt.md`
- `/docs/contracts/`

## Goal

Implement workers that consume from named queues, render the right prompt, call the appropriate adapter via the router, and persist artifacts and metadata. Identity validation must score every image. Cost is recorded per stage.

## Queues to Implement

- `idea-generation` → `ideas.generate`
- `script-generation` → `scripts.generate`
- `image-generation` → `images.generate`
- `identity-validation` → `images.validateIdentity`
- `voice-generation` → `voice.synthesize`

## Constraints

- Workers are stateless and idempotent.
- Use deterministic object-storage keys: `tenants/{t}/personas/{p}/{pipelineRunId}/{stage}/{filename}`.
- Persist `RenderJob` rows with status transitions.
- Every external call goes through the Router. No direct SDK use.
- Identity scoring uses `FaceConsistencyProvider` and writes `identityScore` on `ImageAsset`.
- On `ContentRefused` from a vendor, route to compliance handler and mark the job `failed`.

## Files to Create

- `/services/worker/src/workers/idea.ts`
- `/services/worker/src/workers/script.ts`
- `/services/worker/src/workers/image.ts`
- `/services/worker/src/workers/identity.ts`
- `/services/worker/src/workers/voice.ts`
- `/services/worker/src/lib/storage-keys.ts`
- `/services/worker/src/lib/orchestrator-events.ts`
- `/services/worker/test/workers/*.test.ts`

## Files to Modify

- Orchestrator: enqueue stage chain on script approval.
- API endpoints `POST /content-ideas`, `POST /scripts`, `POST /assets/image`, `POST /assets/voice` enqueue jobs.

## Expected Behavior

- An approved persona + idea produces approved scripts (auto if confident) and validated images and voice.
- A failed identity score below threshold creates a `ReviewTask`.
- Every job persists input, output, vendor, model, latency, cost, and attempts.
- Replays of the same job key produce the same artifact key (idempotent).

## Acceptance Criteria

- A pipeline run from idea → script → image → identity → voice succeeds end-to-end against mock adapters.
- Real adapters succeed when configured; failures classify correctly.
- Cost ledger sums match the per-asset budget computation.
- Identity score below threshold blocks downstream stages and creates a review task.

## Testing Requirements

- Unit tests per worker (happy path + 1 transient failure + 1 validation failure).
- Idempotency test: replay same job → no duplicate artifacts or rows.
- E2E pipeline test using mock adapters.
- Cost record tests.

## What NOT to Do

- Do not run video, lipsync, subtitle, or compositing yet.
- Do not skip identity validation.
- Do not call vendor SDKs directly.
- Do not store secrets in worker code.
