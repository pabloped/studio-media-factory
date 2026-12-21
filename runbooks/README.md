# Incident Runbooks

Each runbook follows the same shape:

1. **Trigger** — the alert / observation that fires the runbook.
2. **Impact** — what is degraded for users while the incident is open.
3. **Diagnosis** — concrete commands / queries to confirm the problem.
4. **Mitigation** — short-term steps to stop the bleeding.
5. **Resolution** — fix and verification.
6. **Postmortem** — required follow-up.

Owners: every runbook lists a primary + backup owner. Update the table when
team rotation changes.

| ID | Runbook | Primary | Backup |
|---|---|---|---|
| R-01 | [DLQ growth](dlq-growth.md) | platform-oncall | platform-eng |
| R-02 | [Vendor outage](vendor-outage.md) | platform-oncall | platform-eng |
| R-03 | [Budget breach](budget-breach.md) | finance-eng | platform-oncall |
| R-04 | [Review backlog](review-backlog.md) | content-ops | platform-oncall |
| R-05 | [Publishing auth expired](publish-auth-expired.md) | content-ops | platform-eng |
| R-06 | [Identity-deny-list breach](identity-breach.md) | trust-safety | platform-oncall |
| R-07 | [GPU pool saturation](gpu-saturation.md) | platform-oncall | platform-eng |
| R-08 | [Storage unavailable](storage-unavailable.md) | platform-oncall | platform-eng |
| R-09 | [Optimization-loop misfire](optimization-misfire.md) | data-eng | content-ops |
| R-10 | [Compliance fail spike](compliance-fail-spike.md) | trust-safety | content-ops |
