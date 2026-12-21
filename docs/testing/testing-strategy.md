# Testing Strategy

## Overview

The platform's reliability hinges on testable boundaries. The strategy is layered: unit tests cover pure logic; integration tests cover modules with real DB/queue; contract tests cover vendor adapters; end-to-end tests exercise full pipelines on mocks; cost/compliance tests guard cross-cutting concerns.

## Test Pyramid

```mermaid
flowchart TB
    E2E[End-to-End Pipeline Tests] --> CONT[Contract Tests]
    CONT --> INT[Integration Tests]
    INT --> UNIT[Unit Tests]
    UNIT --> SNAP[Snapshot Tests for Prompts]
    style UNIT fill:#dfd
    style INT fill:#dfd
    style CONT fill:#dfd
    style E2E fill:#fdf
    style SNAP fill:#dfd
```

## Test Surfaces

```mermaid
flowchart LR
    subgraph Unit
      U1[Pure functions]
      U2[Validators]
      U3[Reducers / pickers]
    end
    subgraph Integration
      I1[DB modules]
      I2[Queue + workers]
      I3[Auth/RBAC]
    end
    subgraph Contract
      C1[LLM adapter]
      C2[Image adapter]
      C3[Voice adapter]
      C4[Video adapter]
      C5[Lipsync adapter]
      C6[Subtitle adapter]
      C7[Editing adapter]
      C8[Publishing adapter]
      C9[Analytics adapter]
      C10[Storage adapter]
    end
    subgraph E2E
      E1["Idea → Publish on mocks"]
      E2["Idea → Publish on live (smoke)"]
    end
    subgraph Cross-cutting
      X1[Cost guardrail]
      X2[Compliance review]
      X3[Prompt snapshot]
    end
```

---

## Unit Tests

- Cover pure logic: validators, schedulers, scoring, reducers, error classifiers.
- No I/O. No real DB. No real Redis.
- Run on every commit; complete in seconds.

## Integration Tests

- Run against real PostgreSQL and Redis (containerized).
- Cover modules end-to-end through the public API of the module.
- Required for: every API module, every worker, every repository.
- Tenant isolation tests live here.

## Contract Tests for Vendor Adapters

```mermaid
flowchart LR
    SPEC[Capability Spec] --> CASES[Shared Test Cases]
    CASES --> A1[Adapter A]
    CASES --> A2[Adapter B]
    CASES --> AM[Mock Adapter]
    A1 & A2 & AM --> RES{All pass?}
    RES -- yes --> OK[Adapter is interchangeable]
    RES -- no --> BLOCK[Block release]
```

- One shared test suite per capability.
- Every registered adapter must pass the same suite.
- Live calls are gated by an env flag and use a recorded-response mode by default for CI.

## Queue Worker Tests

- Validate idempotency: replay the same job key, expect no duplicate side effects.
- Validate retry classification: transient errors retry, validation errors do not.
- Validate dead-letter handoff after attempts exhausted.
- Validate event emission and downstream stage enqueue.

## End-to-End Pipeline Tests

- Use mock adapters across all capabilities.
- Drive a full pipeline run from `POST /content-ideas` through `POST /reviews/.../approve` to a published post on a mock platform.
- Verify cost ledger totals.
- Verify all expected `RenderJob`, `ReviewTask`, `ComplianceCheck`, `PublishedPost`, and `AnalyticsSnapshot` rows.

## Mock Vendor Responses

- Mock adapters live in `/packages/adapters/mock/`.
- Each mock supports deterministic outputs by seed.
- Mocks may inject configurable failure modes (rate limit, transient, refusal).
- Recorded real responses live in `/packages/adapters/{vendor}/__fixtures__/`.

## Snapshot Testing for Generated Prompts

- For each prompt template, snapshots are stored for representative variable bindings.
- A change in a template requires updating snapshots and adding a test case to the self-test plan.
- Snapshots are reviewed in PR; surprising diffs gate merging.

## Cost Guardrail Tests

```mermaid
flowchart LR
    INP[Synthetic run] --> CALC[Cost calculator]
    CALC --> ACT[Actual ledger sum]
    ACT --> CMP[Compare]
    CMP -- within tolerance --> PASS
    CMP -- over tolerance --> FAIL
```

- A nightly synthetic run produces a known set of artifacts on mocks.
- Total cost recorded must match expected within tolerance (e.g. 1%).
- Per-asset budget breach test: a synthetic run exceeding budget must be aborted.

## Compliance Review Tests

- Fixture set of risky inputs and expected decisions.
- Run the deterministic rules and the LLM compliance reviewer (mocked) against the fixtures.
- Required to pass before any deployment to staging.

## Test Data

- Personas, scripts, and assets used in tests live under `/test/fixtures/`.
- Fixtures are fictional and free of any real-person likeness or copyrighted content.

## Performance / Load Tests

- Run on staging with synthetic traffic.
- Targets: API latency p95 under 300ms for reads, p95 under 1s for write+enqueue, queue throughput meeting per-stage SLOs.
- Chaos: random worker kills, simulated vendor 5xx storms.

## Coverage Targets

| Layer | Coverage |
|---|---|
| Unit | ≥ 90% |
| Integration | ≥ 80% of modules |
| Contract | 100% of capabilities |
| E2E | At least one happy path + 3 failure paths |

## CI Gates

- Lint, typecheck, unit, integration tests on every PR.
- Contract tests against mock + recorded responses on PR.
- Live contract tests on a scheduled cron (env-gated).
- Snapshot tests must commit reviewed updates.
- Coverage threshold enforced.

## Local Developer Loop

```mermaid
flowchart LR
    DEV[Edit code] --> WATCH[Watch tests]
    WATCH --> UNIT[Unit fast]
    UNIT --> INT[Integration on commit]
    INT --> PUSH[Push]
    PUSH --> CI[CI]
```
