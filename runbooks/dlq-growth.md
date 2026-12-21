# R-01 — Dead-Letter Queue Growth

**Trigger**: dead-letter queue depth > 50 jobs for any 5-minute window, or
sustained growth over 30 minutes.

**Impact**: pipeline runs are silently dropping work. Operators may not
notice missing assets unless they inspect the run.

## Diagnosis

```bash
# Inspect DLQ size
curl -s -H "$T" http://localhost:3000/api/v1/audit | \
  jq '[.[] | select(.action=="job.failed")] | length'
```

Look at the most recent DLQ entries; group by `(stage, vendor, errorClass)`.

## Mitigation

1. If a single vendor is responsible, mark it `disabled` via
   `POST /api/v1/vendors/{id}` so the router routes through the fallback chain.
2. If a stage is responsible, pause new pipeline starts (operators stop
   posting `/render-jobs`) while you investigate.

## Resolution

- For `Validation` failures: fix the upstream prompt or input.
- For `Transient` failures: confirm the vendor has recovered, then requeue
  the DLQ items.
- For `PolicyRejected` / `ContentRefused`: review with trust & safety
  before requeueing.

Verification: DLQ size returns to 0 and the next batch of pipeline runs
completes without DLQ growth.

## Postmortem

Record root cause + introduce an alert tuning change (threshold, window,
vendor blacklist) within 5 working days.
