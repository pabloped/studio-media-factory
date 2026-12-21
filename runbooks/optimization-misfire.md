# R-09 — Optimization Loop Misfire

**Trigger**: optimization proposals are produced for personas with no
evidence (empty `evidencePostIds`), or proposals are auto-applied without
review when `FEATURE_OPTIMIZATION_AUTO_APPLY=false`.

**Impact**: prompt registry could move to inferior versions silently;
operator trust erodes.

## Diagnosis

- Inspect recent `OptimizationProposal` rows via
  `GET /api/v1/optimization/proposals?personaId=...`.
- Confirm `FEATURE_OPTIMIZATION_AUTO_APPLY` is set as expected.

## Mitigation

- Toggle the auto-apply flag off until investigation completes.
- Move any inadvertently activated `PromptVersion` back to `deprecated`
  and re-activate the prior version.

## Resolution

- Fix scoring inputs (insufficient analytics window, missing snapshots).
- Confirm new proposals reference real posts.

## Postmortem

- Verify the optimization worker is reading the correct objective.
- Document the scenario; consider gating auto-apply behind both the flag
  and a per-tenant opt-in.
