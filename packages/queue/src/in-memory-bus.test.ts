import { TransientError, ValidationError, createLogger } from '@aivg/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextDelayMs } from './backoff.js';
import { InMemoryJobBus } from './in-memory-bus.js';
import { ALL_QUEUES, QUEUE_TOPOLOGY } from './topology.js';
import type { JobEnvelope } from './types.js';

const logger = createLogger({ service: 'test', level: 'fatal' });

/** Let the promises that are ready run, without moving the clock. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe('InMemoryJobBus', () => {
  let bus: InMemoryJobBus;

  beforeEach(() => {
    vi.useFakeTimers();
    bus = new InMemoryJobBus(logger);
  });

  afterEach(async () => {
    await bus.stop();
    vi.useRealTimers();
  });

  it('runs a job with its payload and tells the handler about the job', async () => {
    const seen: Array<{ payload: unknown; job: JobEnvelope }> = [];
    bus.consume('image-generation', async (payload, context) => {
      seen.push({ payload, job: context.job });
    });
    await bus.start();
    const { jobId } = await bus.enqueue('image-generation', {
      type: 'image.run',
      payload: { prompt: 'a lighthouse' },
      pipelineRunId: 'r_1',
      stage: 'image',
      correlationId: 'c_1',
    });
    await flush();

    expect(seen).toHaveLength(1);
    expect(seen[0]!.payload).toEqual({ prompt: 'a lighthouse' });
    expect(seen[0]!.job).toMatchObject({
      id: jobId,
      queue: 'image-generation',
      type: 'image.run',
      attempt: 1,
      pipelineRunId: 'r_1',
      stage: 'image',
      correlationId: 'c_1',
      maxAttempts: QUEUE_TOPOLOGY['image-generation'].retry.maxAttempts,
    });
    expect(await bus.size('image-generation')).toBe(0);
  });

  it('holds the jobs until it is started', async () => {
    const handler = vi.fn(async () => {});
    bus.consume('idea-generation', handler);
    await bus.enqueue('idea-generation', { type: 'idea.run', payload: {} });
    await flush();
    expect(handler).not.toHaveBeenCalled();
    expect(await bus.size('idea-generation')).toBe(1);

    await bus.start();
    await flush();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('runs the jobs of a queue in the order they came', async () => {
    const order: number[] = [];
    bus.consume('publishing', async (payload) => {
      order.push((payload as { n: number }).n);
    });
    await bus.start();
    for (let n = 1; n <= 5; n += 1) {
      await bus.enqueue('publishing', { type: 'publish.post', payload: { n } });
    }
    await flush();
    expect(order).toEqual([1, 2, 3, 4, 5]);
  });

  it('retries a job that fails for a temporary reason, after a pause', async () => {
    let calls = 0;
    bus.consume('idea-generation', async () => {
      calls += 1;
      if (calls < 3) throw new TransientError('busy');
    });
    await bus.start();
    await bus.enqueue('idea-generation', { type: 'idea.run', payload: {} });
    await flush();
    expect(calls).toBe(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(3);
    expect(await bus.size('dead-letter')).toBe(0);
  });

  it('retries an error it knows nothing about', async () => {
    let calls = 0;
    bus.consume('idea-generation', async () => {
      calls += 1;
      if (calls === 1) throw new Error('something odd');
    });
    await bus.start();
    await bus.enqueue('idea-generation', { type: 'idea.run', payload: {} });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(2);
  });

  it('sends a job to the dead letters at once when retrying cannot help', async () => {
    let calls = 0;
    bus.consume('script-generation', async () => {
      calls += 1;
      throw new ValidationError('bad script');
    });
    await bus.start();
    const { jobId } = await bus.enqueue('script-generation', {
      type: 'script.run',
      payload: { id: 1 },
    });
    await vi.advanceTimersByTimeAsync(600_000);

    expect(calls).toBe(1);
    expect(await bus.size('dead-letter')).toBe(1);
    const dead: JobEnvelope[] = [];
    bus.consume('dead-letter', async (_payload, context) => {
      dead.push(context.job);
    });
    await flush();
    expect(dead[0]).toMatchObject({ id: jobId, queue: 'dead-letter', payload: { id: 1 } });
  });

  it('gives up after the attempts the job allows', async () => {
    let calls = 0;
    bus.consume('idea-generation', async () => {
      calls += 1;
      throw new TransientError('still busy');
    });
    await bus.start();
    await bus.enqueue('idea-generation', { type: 'idea.run', payload: {}, maxAttempts: 3 });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls).toBe(3);
    expect(await bus.size('dead-letter')).toBe(1);
  });

  it('holds a delayed job until its time', async () => {
    const handler = vi.fn(async () => {});
    bus.consume('composite-render', handler);
    await bus.start();
    await bus.enqueue('composite-render', { type: 'composite.run', payload: {}, delayMs: 5_000 });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(handler).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('drops the delayed jobs when it stops', async () => {
    const handler = vi.fn(async () => {});
    bus.consume('composite-render', handler);
    await bus.start();
    await bus.enqueue('composite-render', { type: 'composite.run', payload: {}, delayMs: 5_000 });
    await bus.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(handler).not.toHaveBeenCalled();
  });

  it('runs no more jobs at once than the queue allows', async () => {
    const queue = 'composite-render';
    const limit = QUEUE_TOPOLOGY[queue].maxConcurrent;
    let running = 0;
    let most = 0;
    const release: Array<() => void> = [];
    bus.consume(queue, async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise<void>((resolve) => release.push(resolve));
      running -= 1;
    });
    await bus.start();
    for (let i = 0; i < limit + 3; i += 1) {
      await bus.enqueue(queue, { type: 'composite.run', payload: {} });
    }
    await flush();
    expect(running).toBe(limit);
    expect(await bus.size(queue)).toBe(3);

    while (release.length > 0) {
      release.shift()!();
      await flush();
    }
    expect(most).toBe(limit);
    expect(await bus.size(queue)).toBe(0);
  });

  it('allows one consumer for each queue', () => {
    bus.consume('review', async () => {});
    expect(() => bus.consume('review', async () => {})).toThrow(/already has a subscriber/);
  });

  it('tells a handler when the bus is stopping', async () => {
    let aborted: boolean | undefined;
    let finish: () => void = () => {};
    bus.consume('analytics', async (_payload, context) => {
      await new Promise<void>((resolve) => (finish = resolve));
      aborted = context.signal.aborted;
    });
    await bus.start();
    await bus.enqueue('analytics', { type: 'analytics.run', payload: {} });
    await flush();
    await bus.stop();
    finish();
    await flush();
    expect(aborted).toBe(true);
  });
});

describe('queues', () => {
  it('has a setting for every queue, and each stage has one queue', () => {
    expect(ALL_QUEUES).toContain('dead-letter');
    const stages = ALL_QUEUES.map((name) => QUEUE_TOPOLOGY[name].stage).filter((s) => s !== null);
    expect(new Set(stages).size).toBe(stages.length);
    for (const name of ALL_QUEUES) {
      const config = QUEUE_TOPOLOGY[name];
      expect(config.name, name).toBe(name);
      // Dead letters are kept for a person to look at, not worked on.
      if (name === 'dead-letter') continue;
      expect(config.maxConcurrent, name).toBeGreaterThan(0);
      expect(config.retry.maxAttempts, name).toBeGreaterThan(0);
    }
  });
});

describe('nextDelayMs', () => {
  const policy = { maxAttempts: 5, backoffInitialMs: 1_000, backoffMaxMs: 10_000, jitterPct: 0 };

  it('doubles the pause with each attempt, up to the maximum', () => {
    expect([1, 2, 3, 4, 5, 6].map((attempt) => nextDelayMs(policy, attempt))).toEqual([
      1_000, 2_000, 4_000, 8_000, 10_000, 10_000,
    ]);
  });

  it('varies the pause by the jitter and never below zero', () => {
    const jittery = { ...policy, jitterPct: 25 };
    for (let i = 0; i < 200; i += 1) {
      const delay = nextDelayMs(jittery, 2);
      expect(delay).toBeGreaterThanOrEqual(1_500);
      expect(delay).toBeLessThanOrEqual(2_500);
    }
    expect(nextDelayMs({ ...policy, backoffInitialMs: 0 }, 1)).toBe(0);
  });
});
