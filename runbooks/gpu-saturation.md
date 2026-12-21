# R-07 — GPU Pool Saturation

**Trigger**: video / lipsync / composite queue depth grows monotonically
for 15 minutes, or worker p95 latency exceeds the SLO.

**Impact**: long pipeline tail; downstream review queue fills behind it.

## Diagnosis

- Inspect queue depths via the in-memory bus (or BullMQ admin in production).
- Confirm no single render-job is blocking the worker (heartbeat staleness).

## Mitigation

- Scale GPU worker pool horizontally (in production: Kubernetes HPA).
- For the in-memory dev bus: raise `QUEUE_TOPOLOGY[<queue>].maxConcurrent`
  in `packages/queue/src/topology.ts` and restart.
- Pause non-critical pipeline starts.

## Resolution

- Confirm queue drains; latency returns to SLO.
- Tune retry backoff if the cause was a transient vendor that produced
  excessive retries.

## Postmortem

- Document saturation cause; consider GPU pool dedicated to this tenant
  if recurrent.
