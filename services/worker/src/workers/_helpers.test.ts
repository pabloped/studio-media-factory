import { FatalError, TransientError } from '@aivg/core';
import type { JobHandler, JobHandlerContext } from '@aivg/queue';
import type { Runtime } from '@aivg/runtime';
import { describe, expect, it } from 'vitest';
import { registerStageWorker } from './_helpers.js';

/**
 * A runtime with only what a stage worker touches: the queue, which hands
 * over the handler, and the pipeline, which records what was marked.
 */
function fakeRuntime(): {
  runtime: Runtime;
  marks: string[];
  run: (attempt: number) => Promise<void>;
} {
  const marks: string[] = [];
  let handler: JobHandler<Record<string, unknown>> | undefined;
  const runtime = {
    logger: { error: () => undefined, warn: () => undefined, info: () => undefined },
    jobBus: {
      consume: (_queue: string, h: JobHandler<Record<string, unknown>>) => {
        handler = h;
      },
    },
    pipeline: {
      markRunning: async () => void marks.push('running'),
      markSucceeded: async () => void marks.push('succeeded'),
      markRetrying: async (_id: string, error: { message: string }) =>
        void marks.push(`retrying: ${error.message}`),
      markFailed: async (_id: string, error: { message: string }) =>
        void marks.push(`failed: ${error.message}`),
    },
  } as unknown as Runtime;
  const run = async (attempt: number): Promise<void> => {
    const ctx = {
      job: { id: 'j_1', attempt, maxAttempts: 3 },
      signal: new AbortController().signal,
    } as unknown as JobHandlerContext;
    await handler!({ renderJobId: 'rj_1' }, ctx).catch(() => undefined);
  };
  return { runtime, marks, run };
}

describe('registerStageWorker', () => {
  it('marks the job running and then succeeded', async () => {
    const { runtime, marks, run } = fakeRuntime();
    registerStageWorker(runtime, 'composite-render', async () => undefined);
    await run(1);
    expect(marks).toEqual(['running', 'succeeded']);
  });

  it('marks the job as retrying, with the error, while the queue will try it again', async () => {
    const { runtime, marks, run } = fakeRuntime();
    registerStageWorker(runtime, 'composite-render', async () => {
      throw new TransientError('ffmpeg failed');
    });
    await run(1);
    await run(2);
    expect(marks).toEqual([
      'running',
      'retrying: ffmpeg failed',
      'running',
      'retrying: ffmpeg failed',
    ]);
  });

  it('marks the job as failed on its last attempt', async () => {
    // Before, a job whose retries ran out stayed "running", and whoever
    // waited for the run waited for ever.
    const { runtime, marks, run } = fakeRuntime();
    registerStageWorker(runtime, 'composite-render', async () => {
      throw new TransientError('ffmpeg failed');
    });
    await run(3);
    expect(marks).toEqual(['running', 'failed: ffmpeg failed']);
  });

  it('marks the job as failed at once for an error that is not retried', async () => {
    const { runtime, marks, run } = fakeRuntime();
    registerStageWorker(runtime, 'composite-render', async () => {
      throw new FatalError('the script has no scenes');
    });
    await run(1);
    expect(marks).toEqual(['running', 'failed: the script has no scenes']);
  });

  it('follows the queue for an error it does not know, which the queue retries', async () => {
    const { runtime, marks, run } = fakeRuntime();
    registerStageWorker(runtime, 'composite-render', async () => {
      throw new Error('something else');
    });
    await run(1);
    await run(3);
    expect(marks).toEqual([
      'running',
      'retrying: something else',
      'running',
      'failed: something else',
    ]);
  });

  it('passes the failure on to the queue, which decides the retry', async () => {
    const { runtime } = fakeRuntime();
    let handler: JobHandler<Record<string, unknown>> | undefined;
    (runtime.jobBus as unknown as { consume: unknown }).consume = (
      _queue: string,
      h: JobHandler<Record<string, unknown>>,
    ) => {
      handler = h;
    };
    registerStageWorker(runtime, 'composite-render', async () => {
      throw new TransientError('ffmpeg failed');
    });
    const ctx = {
      job: { id: 'j_1', attempt: 1, maxAttempts: 3 },
      signal: new AbortController().signal,
    } as unknown as JobHandlerContext;
    await expect(handler!({ renderJobId: 'rj_1' }, ctx)).rejects.toThrow('ffmpeg failed');
  });
});
