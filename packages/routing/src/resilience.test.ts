import { FatalError, RateLimitedError, TransientError, ValidationError } from '@aivg/core';
import type { CostLedger, CostRecord } from '@aivg/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetGuard } from './budget-guard.js';
import { CircuitBreakerRegistry } from './circuit-breaker.js';
import { withRetry } from './retry.js';

const FAST = { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2, jitterPct: 0 };

describe('withRetry', () => {
  it('returns the result of the first attempt that works', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TransientError('busy'))
      .mockRejectedValueOnce(new RateLimitedError('slow down'))
      .mockResolvedValue('done');
    expect(await withRetry(fn, FAST)).toBe('done');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('gives up after the allowed attempts and throws the last error', async () => {
    const fn = vi.fn(async () => {
      throw new TransientError('always busy');
    });
    await expect(withRetry(fn, FAST)).rejects.toThrow('always busy');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it.each([new ValidationError('bad input'), new FatalError('broken')])(
    'does not retry an error that will not go away: %s',
    async (error) => {
      const fn = vi.fn(async () => {
        throw error;
      });
      await expect(withRetry(fn, FAST)).rejects.toBe(error);
      expect(fn).toHaveBeenCalledTimes(1);
    },
  );

  it('retries an error it knows nothing about', async () => {
    const fn = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValue(7);
    expect(await withRetry(fn, FAST)).toBe(7);
  });

  it('waits longer before each new attempt', async () => {
    vi.useFakeTimers();
    try {
      const at: number[] = [];
      const fn = vi.fn(async () => {
        at.push(Date.now());
        throw new TransientError('busy');
      });
      const outcome = withRetry(fn, {
        maxAttempts: 4,
        baseDelayMs: 100,
        maxDelayMs: 250,
        jitterPct: 0,
      }).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(10_000);
      await outcome;
      // 100 ms, then 200 ms, then the maximum of 250 ms.
      expect(at.slice(1).map((t, i) => t - at[i]!)).toEqual([100, 200, 250]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CircuitBreakerRegistry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const breaker = (): CircuitBreakerRegistry =>
    new CircuitBreakerRegistry({ errorRatePct: 50, cooldownMs: 30_000, windowSize: 10 });
  const record = (b: CircuitBreakerRegistry, outcomes: boolean[], vendor = 'local-comfy'): void => {
    for (const ok of outcomes) b.record('image', vendor, ok);
  };

  it('stays closed for a provider it has not seen', () => {
    expect(breaker().isOpen('image', 'local-comfy')).toBe(false);
  });

  it('does not judge a provider before five calls', () => {
    const b = breaker();
    record(b, [false, false, false, false]);
    expect(b.isOpen('image', 'local-comfy')).toBe(false);
  });

  it('opens when half of the recent calls failed', () => {
    const b = breaker();
    record(b, [true, true, false, false, false]);
    expect(b.isOpen('image', 'local-comfy')).toBe(true);
  });

  it('stays closed while most calls work', () => {
    const b = breaker();
    record(b, [true, true, true, false, false, true, true]);
    expect(b.isOpen('image', 'local-comfy')).toBe(false);
  });

  it('keeps each provider and each capability apart', () => {
    const b = breaker();
    record(b, [false, false, false, false, false]);
    expect(b.isOpen('image', 'local-comfy')).toBe(true);
    expect(b.isOpen('image', 'mock')).toBe(false);
    expect(b.isOpen('voice', 'local-comfy')).toBe(false);
  });

  it('closes again after the pause, and starts counting from zero', () => {
    const b = breaker();
    record(b, [false, false, false, false, false]);
    vi.advanceTimersByTime(30_000);
    expect(b.isOpen('image', 'local-comfy')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(b.isOpen('image', 'local-comfy')).toBe(false);
    record(b, [false, false, false, false]);
    expect(b.isOpen('image', 'local-comfy')).toBe(false);
  });

  it('looks only at the most recent calls', () => {
    const b = breaker();
    // Ten calls that worked, then failures: five of fifteen is a third, but
    // five of the last ten is half.
    record(
      b,
      Array.from({ length: 10 }, () => true),
    );
    record(b, [false, false, false, false]);
    expect(b.isOpen('image', 'local-comfy')).toBe(false);
    record(b, [false]);
    expect(b.isOpen('image', 'local-comfy')).toBe(true);
  });

  it('stays open through the pause, whatever is recorded meanwhile', () => {
    const b = breaker();
    record(b, [false, false, false, false, false]);
    record(
      b,
      Array.from({ length: 10 }, () => true),
    );
    expect(b.isOpen('image', 'local-comfy')).toBe(true);
  });
});

describe('BudgetGuard', () => {
  /** A ledger that answers each sum with a fixed amount and records the window. */
  function ledger(spent: { asset?: number; persona?: number; tenant?: number }) {
    const windows: Array<{ scope: string; from: string; to: string }> = [];
    const stub: CostLedger = {
      record: async (entry: CostRecord) => entry,
      sumByAsset: async () => spent.asset ?? 0,
      sumByPersona: async (_id, from, to) => {
        windows.push({ scope: 'persona', from, to });
        return spent.persona ?? 0;
      },
      sumByTenant: async (_id, from, to) => {
        windows.push({ scope: 'tenant', from, to });
        return spent.tenant ?? 0;
      },
      listByTenant: async () => ({ items: [] }),
    };
    return { stub, windows };
  }
  const caps = { perAssetUSD: 1, perPersonaDailyUSD: 5, tenantMonthlyUSD: 100 };

  it('allows a call that stays under every cap', async () => {
    const guard = new BudgetGuard(ledger({ asset: 0.4, persona: 2, tenant: 50 }).stub, caps);
    const decision = await guard.check({
      tenantId: 't',
      personaId: 'p',
      assetId: 'a',
      estimatedCostUSD: 0.5,
    });
    expect(decision).toEqual({ allowed: true });
  });

  it('allows a call that reaches a cap exactly', async () => {
    const guard = new BudgetGuard(ledger({ tenant: 99 }).stub, caps);
    expect((await guard.check({ tenantId: 't', estimatedCostUSD: 1 })).allowed).toBe(true);
  });

  it.each([
    ['asset', { asset: 0.9 }, 'asset'],
    ['persona-daily', { persona: 4.9 }, 'persona-daily'],
    ['tenant-monthly', { tenant: 99.9 }, 'tenant-monthly'],
  ] as const)('refuses a call that would pass the %s cap', async (_name, spent, scope) => {
    const guard = new BudgetGuard(ledger(spent).stub, caps);
    const decision = await guard.check({
      tenantId: 't',
      personaId: 'p',
      assetId: 'a',
      estimatedCostUSD: 0.2,
    });
    expect(decision.allowed).toBe(false);
    expect(decision).toMatchObject({ scope, reason: expect.stringContaining(scope) });
  });

  it('checks only the caps the call gives an id for', async () => {
    const { stub, windows } = ledger({ asset: 99, persona: 99, tenant: 1 });
    const guard = new BudgetGuard(stub, caps);
    expect((await guard.check({ tenantId: 't', estimatedCostUSD: 0.1 })).allowed).toBe(true);
    expect(windows.map((w) => w.scope)).toEqual(['tenant']);
  });

  it('sums a persona over the day and a tenant over the month, in UTC', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-14T15:30:00.000Z'));
    try {
      const { stub, windows } = ledger({});
      await new BudgetGuard(stub, caps).check({
        tenantId: 't',
        personaId: 'p',
        estimatedCostUSD: 0.1,
      });
      expect(windows).toEqual([
        { scope: 'persona', from: '2026-02-14T00:00:00.000Z', to: '2026-02-14T23:59:59.999Z' },
        { scope: 'tenant', from: '2026-02-01T00:00:00.000Z', to: '2026-02-28T23:59:59.999Z' },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
