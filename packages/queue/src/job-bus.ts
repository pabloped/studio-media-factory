import type { EnqueueOptions, JobHandler, QueueName } from './types.js';

/**
 * Abstraction over the underlying queue backend (in-memory for dev,
 * Redis/BullMQ in later phases). All worker code depends on this port.
 */
export interface JobBus {
  enqueue(queue: QueueName, options: EnqueueOptions): Promise<{ jobId: string }>;
  /** Returned cancel function unsubscribes the handler. */
  consume<P>(queue: QueueName, handler: JobHandler<P>): () => Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Inspector view; for the in-memory backend this is exhaustive. */
  size(queue: QueueName): Promise<number>;
}
