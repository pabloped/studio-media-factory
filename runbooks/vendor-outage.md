# R-02 — Vendor Outage

**Trigger**: per-vendor error rate > `CIRCUIT_BREAKER_ERROR_RATE_PCT`
for the configured rolling window. The router's circuit opens automatically
and fallback vendors take traffic.

**Impact**: increased latency and cost (fallback may be more expensive),
and possibly degraded quality if the fallback is the mock or local provider.

## Diagnosis

1. Check `GET /readyz` for adapter-specific health detail.
2. `POST /api/v1/vendors/{capability}/{vendor}/test` to run a one-shot
   health check against the failing vendor.
3. Inspect logs for `circuit open; skipping vendor` entries.

## Mitigation

- Confirm the circuit is open (no further outbound calls hit the failing
  vendor). The router cools down for `CIRCUIT_BREAKER_COOLDOWN_SEC`.
- If outage is confirmed, mark the vendor `disabled` so it's skipped even
  after cool-down.
- Verify the fallback chain is processing traffic.

## Resolution

- When the upstream vendor recovers, mark `enabled` again.
- The breaker will retry; if it stays closed across the cool-down, you're
  back to nominal.

## Postmortem

- Update the vendor's recorded SLA.
- Consider adding an additional fallback if only `mock` was available.
