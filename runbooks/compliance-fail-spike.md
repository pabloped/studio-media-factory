# R-10 — Compliance Fail Spike

**Trigger**: `ComplianceCheck.result === 'fail'` rate > 10% over 1 hour for
any check type (`disclosure`, `likeness`, `copyright`, `policy`, `safety`).

**Impact**: many assets are blocked from publishing; review backlog grows.

## Diagnosis

- Group failures by `checkType` and `personaId` from the audit log.
- Inspect recent prompt or persona changes; correlate.

## Mitigation

- Pause affected personas.
- Roll back prompt versions to a previously stable `active`.

## Resolution

- Tune the responsible prompt or compliance threshold.
- Re-run a sample to confirm the failure rate drops below 1%.

## Postmortem

- If a prompt was the cause, add a self-test case that catches the
  failure before staging.
- Trust & safety review of any externally-published assets that slipped
  through.
