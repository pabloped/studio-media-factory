# Implementation Prompt — Phase 9: Analytics and Optimization Loop

## Context

You will implement analytics ingestion, normalization, rollups, and a feedback loop that proposes prompt and strategy changes based on performance.

Before coding, read:

- `/docs/data/data-model.md` (`AnalyticsSnapshot`, `Experiment`, `ExperimentVariant`)
- `/docs/prompts/analytics-review-prompt.md`
- `/docs/prompts/optimization-prompt.md`

## Goal

Pull metrics from publishing platforms, normalize them, expose rollups, and feed them into an optimization workflow that produces ranked proposals — without auto-applying changes by default.

## Queues to Implement

- `analytics` → `analytics.pull`
- `optimization` → `optimize.run`

## Constraints

- Snapshots are append-only; rollups are derived.
- The optimization run is idempotent given the same inputs.
- Proposals are persisted; activation requires operator approval unless tenant policy allows auto-apply.
- A scoreboard view ranks templates and variants by an objective.

## Files to Create

- `/services/worker/src/workers/analytics-pull.ts`
- `/services/worker/src/workers/optimization.ts`
- `/services/api/src/modules/analytics/` — endpoints for snapshots, rollups, scoreboard.
- `/services/api/src/modules/experiments/`
- `/packages/core/src/optimization/scoring.ts`

## Files to Modify

- Orchestrator: schedule analytics pulls at intervals after publishing.
- Optimization output integrates with prompt registry (proposals create `draft` versions).

## Expected Behavior

- Snapshots are pulled at `t+1h, t+6h, t+24h, t+72h, t+7d` (configurable).
- Rollups expose per-persona, per-platform, per-format, per-hook metrics.
- The optimization run produces proposals (variant suggestions, prompt updates) with rationale.
- Proposals can be staged in shadow mode and tested via cached cases.

## Acceptance Criteria

- Repeating an analytics pull does not create duplicate snapshots.
- Scoreboard query returns ranked variants for a persona/period/objective.
- Optimization output references concrete posts and template versions.
- A proposal can be activated, staged, or dismissed via API.

## Testing Requirements

- Snapshot dedup test.
- Rollup correctness test against fixture data.
- Optimization-prompt schema validation test.
- Auto-apply policy test (off by default; on for opted-in tenants).

## What NOT to Do

- Do not auto-apply prompt changes globally.
- Do not store raw platform payloads beyond retention policy.
- Do not run optimization unattended on tenants without an objective configured.
- Do not let one persona's poor performance affect another's ranking.
