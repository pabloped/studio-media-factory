# R-04 — Review Backlog

**Trigger**: `ReviewTask` count in `pending` exceeds the configured SLA
(default: > 50 pending tasks per reviewer or any task pending > 24h).

**Impact**: composite assets are queued behind a human gate and cannot
progress to scheduling/publishing.

## Diagnosis

```bash
curl -s -H "$T" 'http://localhost:3000/api/v1/reviews?status=pending' | \
  jq '[.items[] | { id, stage, createdAt }]'
```

Check distribution by `stage` and reviewer assignment.

## Mitigation

- Re-balance reviewer assignment.
- For non-blocking shadow tasks, deprioritize until backlog clears.
- If backlog is caused by upstream over-generation, pause new
  `/render-jobs` posts until reviewers catch up.

## Resolution

- Add reviewer capacity (operator action).
- Tune persona `reviewPolicy` — lower-risk personas can move from `manual`
  to `auto-if-confident` for some stages.

## Postmortem

- Review how identity score / compliance flags drove the volume.
- Adjust `IDENTITY_SCORE_THRESHOLD` if too many false rejects are flooding
  the queue.
