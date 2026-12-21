# Implementation Prompt — Phase 3: Vendor Abstraction Layer

## Context

You will implement the capability-based vendor abstraction layer. All future workers will go through this layer. No business logic may import a vendor SDK directly.

Before coding, read:

- `/docs/architecture/vendor-abstraction.md`
- `/docs/architecture/jobs-and-workers.md` (error taxonomy + retry policy)
- `/docs/contracts/` (input/output shapes)

## Goal

Deliver capability interfaces, a router with policy + cost tracking, and at least one mock and one real adapter per capability. Provide contract tests that pass against any adapter.

## Capabilities to Implement

`LLMProvider`, `ImageProvider`, `FaceConsistencyProvider`, `VoiceProvider`, `VideoProvider`, `AvatarLipsyncProvider`, `SubtitleProvider`, `EditingProvider`, `PublishingProvider`, `AnalyticsProvider`, `StorageProvider`.

## Constraints

- Capability interfaces live in `/packages/core/src/capabilities/`.
- Adapters live in `/packages/adapters/{vendor}/` and implement one or more capabilities.
- A `VendorRegistry` resolves `(capability, tenant, tier) → adapter` based on `VendorProvider` rows.
- A `Router` wraps every adapter call with: cost recording, telemetry, error classification, retries, and circuit breaker.
- All errors translate to the canonical taxonomy (`RateLimited`, `Transient`, `Validation`, `ContentRefused`, `AuthExpired`, `PolicyRejected`, `NotFound`, `Fatal`).
- Secrets resolve from a secret manager via `VendorCredentialReference.secretLocator`. Never read raw secrets from `VendorProvider.config`.

## Files to Create

- `/packages/core/src/capabilities/*.ts` — interfaces and shared types.
- `/packages/core/src/router/router.ts` — routing + retry + cost.
- `/packages/core/src/router/circuit-breaker.ts`.
- `/packages/core/src/router/cost-ledger.ts`.
- `/packages/adapters/mock/*` — mock adapter for every capability.
- `/packages/adapters/{vendor}/*` — at least one real adapter per capability.
- `/packages/core/test/contracts/*.contract.test.ts` — one contract test per capability run against every registered adapter.

## Files to Modify

- API: add `POST /vendors/{id}/test` to invoke `healthCheck`.
- Worker: register the `Router` with all adapters at boot.

## Expected Behavior

- Calling `router.call("image.generate", input, { tenantId, personaId })` resolves an adapter, executes, records a `CostRecord`, and emits telemetry.
- On `RateLimited` / `Transient`, the router retries with exponential backoff + jitter.
- On `AuthExpired`, the adapter is marked `degraded` and the router falls back per config.
- Mock adapters return deterministic outputs based on a seed.

## Acceptance Criteria

- Contract tests pass for every (capability, adapter) pair.
- Cost ledger records non-zero cost for live calls; zero for mocks.
- Replacing a vendor in config does not require code changes.
- A failing vendor does not cascade: circuit opens after threshold, then closes after a cool-down.

## Testing Requirements

- Unit tests for router (retries, classification, fallback chain).
- Contract tests per capability (live or recorded responses behind a flag).
- Replay tests using stored vendor responses.
- Circuit-breaker timing test.

## What NOT to Do

- Do not call vendor SDKs from business logic.
- Do not store secrets in the database.
- Do not implement adapters not listed by capability.
- Do not optimize routing prematurely (no ML, no learned routing).
