# R-03 — Budget Breach

**Trigger**: `BudgetGuard` denies a call (`asset` / `persona-daily` /
`tenant-monthly` cap). API requests return 500 with the `Fatal` error class
and a `Budget guard denied call` message.

**Impact**: pipeline runs for the affected tenant/persona stop until the
budget window resets or the cap is raised.

## Diagnosis

```bash
curl -s -H "$T" http://localhost:3000/api/v1/budgets
```

The response shows `caps` and `utilization` per tenant. Cross-check against
`GET /api/v1/costs/records`.

## Mitigation

- If the breach is correct (intended cap), pause new runs for that
  persona/tenant.
- If the breach is unexpected, investigate the cost ledger for outlier
  vendor calls (`COST_PER_ASSET_USD_DEFAULT` may have been set too low for
  this content type).
- Temporarily raise the cap via an env override and restart.

## Resolution

- Fix the persona / vendor / template generating the runaway cost.
- Restore the original cap.
- Add a per-template cost annotation if the breach was caused by a specific
  prompt that's now significantly more expensive than expected.

## Postmortem

- Confirm the alert fired before 100% utilization (warnings at 80/90 should
  have triggered).
- Review the prompt or vendor rotation that caused the spike.
