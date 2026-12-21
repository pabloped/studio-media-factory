import type { QueueRetryPolicy } from './topology.js';

/**
 * Exponential backoff with bounded jitter, in milliseconds.
 * `attempt` is 1-indexed (the attempt that just failed).
 */
export function nextDelayMs(policy: QueueRetryPolicy, attempt: number): number {
  const base = Math.min(policy.backoffMaxMs, policy.backoffInitialMs * 2 ** (attempt - 1));
  const jitter = base * (policy.jitterPct / 100);
  const offset = (Math.random() * 2 - 1) * jitter;
  return Math.max(0, Math.round(base + offset));
}
