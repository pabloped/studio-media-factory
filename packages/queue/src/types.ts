import type { PipelineRunId, PipelineStage } from '@aivg/domain';

export type QueueName =
  | 'idea-generation'
  | 'script-generation'
  | 'image-generation'
  | 'identity-validation'
  | 'voice-generation'
  | 'video-generation'
  | 'lipsync-render'
  | 'subtitle'
  | 'composite-render'
  | 'review'
  | 'publishing'
  | 'analytics'
  | 'optimization'
  | 'dead-letter';

export type JobStatus =
  | 'queued'
  | 'running'
  | 'retrying'
  | 'succeeded'
  | 'failed'
  | 'dead_letter'
  | 'cancelled';

export interface JobEnvelope<P = unknown> {
  id: string;
  queue: QueueName;
  type: string;
  payload: P;
  pipelineRunId?: PipelineRunId;
  stage?: PipelineStage;
  attempt: number;
  maxAttempts: number;
  enqueuedAt: string;
  notBefore?: string;
  correlationId?: string;
  idempotencyKey?: string;
}

export interface EnqueueOptions {
  type: string;
  payload: unknown;
  pipelineRunId?: PipelineRunId;
  stage?: PipelineStage;
  maxAttempts?: number;
  delayMs?: number;
  correlationId?: string;
  idempotencyKey?: string;
}

export interface JobHandlerContext {
  job: JobEnvelope;
  signal: AbortSignal;
}

export type JobHandler<P = unknown> = (
  payload: P,
  context: JobHandlerContext,
) => Promise<void>;
