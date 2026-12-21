# R-06 — Identity Deny-List Breach

**Trigger**: `FaceConsistencyProvider.score` returns a value that crosses a
deny-list threshold (e.g., resembles a real person on the deny list), or
`ComplianceCheck` of type `likeness` returns `fail`.

**Impact**: pipeline run pauses; potential reputational / legal risk if any
asset already advanced to publishing.

## Diagnosis

- Inspect the offending `Asset.id` and its `ComplianceCheck` rows.
- Cross-reference the `PersonaVersion` snapshot to see whether visual
  identity drift caused the breach.

## Mitigation

- Mark the asset `rejected`. The publish worker already enforces the
  review-task gate, so publication is blocked.
- Pause the persona (`POST /personas/{id}` with `status: paused`).
- If any post already published, request takedown via the platform.

## Resolution

- Investigate whether the persona's `VisualIdentity` references contain a
  problematic input.
- Update the deny-list embeddings; re-validate the persona.
- Resume the persona once trust & safety signs off.

## Postmortem

- Required: trust & safety review within 24h.
- Confirm sample of recently produced assets was unaffected.
