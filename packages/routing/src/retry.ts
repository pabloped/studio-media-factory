import { isAppError } from '@aivg/core';

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterPct: number;
}

export const DEFAULT_RETRY: RetryOptions = {
  maxAttempts: 3,
  baseDelayMs: 250,
  maxDelayMs: 5_000,
  jitterPct: 25,
};

function delayFor(attempt: number, options: RetryOptions): number {
  const base = Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** (attempt - 1));
  const jitter = base * (options.jitterPct / 100);
  return Math.max(0, Math.round(base + (Math.random() * 2 - 1) * jitter));
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = DEFAULT_RETRY,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error;
      const retryable = isAppError(error) ? error.retryable : true;
      if (!retryable || attempt === options.maxAttempts) throw error;
      const delay = delayFor(attempt, options);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}
