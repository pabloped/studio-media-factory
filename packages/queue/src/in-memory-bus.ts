import { newPrefixedId, isAppError } from '@aivg/core';
import type { Logger } from '@aivg/core';
import { nextDelayMs } from './backoff.js';
import type { JobBus } from './job-bus.js';
import { QUEUE_TOPOLOGY } from './topology.js';
import type { EnqueueOptions, JobEnvelope, JobHandler, QueueName } from './types.js';

interface Subscription {
  handler: JobHandler<unknown>;
  inFlight: number;
}

/**
 * Process-local queue backend used in development and tests. Honors per-queue
 * concurrency, retry/backoff, and dead-letter routing as defined by
 * QUEUE_TOPOLOGY. NOT durable — restarts lose pending jobs.
 */
export class InMemoryJobBus implements JobBus {
  private readonly queues = new Map<QueueName, JobEnvelope[]>();
  private readonly subscriptions = new Map<QueueName, Subscription>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private running = false;
  private readonly abort = new AbortController();

  constructor(private readonly logger: Logger) {
    for (const queue of Object.keys(QUEUE_TOPOLOGY) as QueueName[]) {
      this.queues.set(queue, []);
    }
  }

  async enqueue(
    queue: QueueName,
    options: EnqueueOptions,
  ): Promise<{ jobId: string }> {
    const config = QUEUE_TOPOLOGY[queue];
    const job: JobEnvelope = {
      id: newPrefixedId('j'),
      queue,
      type: options.type,
      payload: options.payload,
      attempt: 0,
      maxAttempts: options.maxAttempts ?? config.retry.maxAttempts,
      enqueuedAt: new Date().toISOString(),
      ...(options.pipelineRunId !== undefined && { pipelineRunId: options.pipelineRunId }),
      ...(options.stage !== undefined && { stage: options.stage }),
      ...(options.correlationId !== undefined && { correlationId: options.correlationId }),
      ...(options.idempotencyKey !== undefined && { idempotencyKey: options.idempotencyKey }),
      ...(options.delayMs !== undefined && {
        notBefore: new Date(Date.now() + options.delayMs).toISOString(),
      }),
    };

    if (options.delayMs && options.delayMs > 0) {
      const timer = setTimeout(() => {
        this.timers.delete(job.id);
        this.push(queue, job);
      }, options.delayMs);
      this.timers.set(job.id, timer);
    } else {
      this.push(queue, job);
    }
    return { jobId: job.id };
  }

  consume<P>(queue: QueueName, handler: JobHandler<P>): () => Promise<void> {
    if (this.subscriptions.has(queue)) {
      throw new Error(`Queue ${queue} already has a subscriber`);
    }
    this.subscriptions.set(queue, {
      handler: handler as JobHandler<unknown>,
      inFlight: 0,
    });
    if (this.running) this.tick(queue);
    return async () => {
      this.subscriptions.delete(queue);
    };
  }

  async start(): Promise<void> {
    this.running = true;
    for (const queue of this.subscriptions.keys()) this.tick(queue);
  }

  async stop(): Promise<void> {
    this.running = false;
    this.abort.abort();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  async size(queue: QueueName): Promise<number> {
    return this.queues.get(queue)?.length ?? 0;
  }

  private push(queue: QueueName, job: JobEnvelope): void {
    this.queues.get(queue)?.push(job);
    if (this.running) this.tick(queue);
  }

  private tick(queue: QueueName): void {
    const sub = this.subscriptions.get(queue);
    if (!sub) return;
    const config = QUEUE_TOPOLOGY[queue];
    const pending = this.queues.get(queue);
    if (!pending) return;

    while (sub.inFlight < config.maxConcurrent && pending.length > 0) {
      const job = pending.shift();
      if (!job) break;
      sub.inFlight += 1;
      void this.execute(queue, job, sub);
    }
  }

  private async execute(
    queue: QueueName,
    job: JobEnvelope,
    sub: Subscription,
  ): Promise<void> {
    job.attempt += 1;
    try {
      await sub.handler(job.payload, { job, signal: this.abort.signal });
      this.logger.debug({ jobId: job.id, queue }, 'job succeeded');
    } catch (error) {
      const retryable = isAppError(error) ? error.retryable : true;
      const remaining = job.maxAttempts - job.attempt;

      if (retryable && remaining > 0) {
        const delay = nextDelayMs(QUEUE_TOPOLOGY[queue].retry, job.attempt);
        this.logger.warn(
          { jobId: job.id, queue, attempt: job.attempt, delay, error: serializeError(error) },
          'job retrying',
        );
        // Use this.push() (NOT queues.get(queue).push() directly) so the
        // tick() loop is triggered after the job lands in the queue.
        // Without the tick(), the retried job sits in the array forever
        // because processing is only kicked off by:
        //   - initial enqueue (via this.push)
        //   - finally block of a finished job
        // A retry on an idle queue with no pending jobs would never run.
        setTimeout(() => this.push(queue, job), delay).unref?.();
      } else if (QUEUE_TOPOLOGY[queue].deadLetterOnFatal) {
        this.logger.error(
          { jobId: job.id, queue, attempt: job.attempt, error: serializeError(error) },
          'job moved to dead-letter',
        );
        this.queues.get('dead-letter')?.push({ ...job, queue: 'dead-letter' });
      } else {
        this.logger.error(
          { jobId: job.id, queue, error: serializeError(error) },
          'job failed (no DLQ)',
        );
      }
    } finally {
      sub.inFlight -= 1;
      if (this.running) this.tick(queue);
    }
  }
}

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { value: String(error) };
}
