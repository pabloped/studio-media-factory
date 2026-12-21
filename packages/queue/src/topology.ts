import type { PipelineStage } from '@aivg/domain';
import type { QueueName } from './types.js';

export interface QueueRetryPolicy {
  maxAttempts: number;
  backoffInitialMs: number;
  backoffMaxMs: number;
  jitterPct: number;
}

export interface QueueConfig {
  name: QueueName;
  stage: PipelineStage | null;
  retry: QueueRetryPolicy;
  maxConcurrent: number;
  /** When true, jobs go to dead-letter on any non-retryable error. */
  deadLetterOnFatal: boolean;
}

const cpuRetry: QueueRetryPolicy = {
  maxAttempts: 5,
  backoffInitialMs: 2_000,
  backoffMaxMs: 120_000,
  jitterPct: 25,
};

const mediaRetry: QueueRetryPolicy = {
  maxAttempts: 4,
  backoffInitialMs: 5_000,
  backoffMaxMs: 300_000,
  jitterPct: 25,
};

const heavyRetry: QueueRetryPolicy = {
  // Bumped from 3 → 6 attempts to cover the case where a heavy upstream
  // stage (SDXL with Hi-res, ~90–180 s) hasn't landed by the
  // time composite first runs. Total wait window ≈ 30 + 60 + 120 + 240
  // + 480 + 900 s ≈ 30 min worst-case.
  maxAttempts: 6,
  backoffInitialMs: 30_000,
  backoffMaxMs: 900_000,
  jitterPct: 25,
};

const publishRetry: QueueRetryPolicy = {
  maxAttempts: 6,
  backoffInitialMs: 30_000,
  backoffMaxMs: 3_600_000,
  jitterPct: 25,
};

export const QUEUE_TOPOLOGY: Record<QueueName, QueueConfig> = {
  'idea-generation': {
    name: 'idea-generation',
    stage: 'idea',
    retry: cpuRetry,
    maxConcurrent: 8,
    deadLetterOnFatal: true,
  },
  'script-generation': {
    name: 'script-generation',
    stage: 'script',
    retry: cpuRetry,
    maxConcurrent: 8,
    deadLetterOnFatal: true,
  },
  'image-generation': {
    name: 'image-generation',
    stage: 'image',
    retry: mediaRetry,
    maxConcurrent: 4,
    deadLetterOnFatal: true,
  },
  'identity-validation': {
    name: 'identity-validation',
    stage: 'identity',
    retry: cpuRetry,
    maxConcurrent: 8,
    deadLetterOnFatal: true,
  },
  'voice-generation': {
    name: 'voice-generation',
    stage: 'voice',
    retry: mediaRetry,
    maxConcurrent: 4,
    deadLetterOnFatal: true,
  },
  'video-generation': {
    name: 'video-generation',
    stage: 'video',
    retry: heavyRetry,
    maxConcurrent: 1,
    deadLetterOnFatal: true,
  },
  'lipsync-render': {
    name: 'lipsync-render',
    stage: 'lipsync',
    retry: heavyRetry,
    maxConcurrent: 1,
    deadLetterOnFatal: true,
  },
  subtitle: {
    name: 'subtitle',
    stage: 'subtitle',
    retry: cpuRetry,
    maxConcurrent: 4,
    deadLetterOnFatal: true,
  },
  'composite-render': {
    name: 'composite-render',
    stage: 'composite',
    retry: heavyRetry,
    maxConcurrent: 1,
    deadLetterOnFatal: true,
  },
  review: {
    name: 'review',
    stage: 'review',
    retry: cpuRetry,
    maxConcurrent: 8,
    deadLetterOnFatal: false,
  },
  publishing: {
    name: 'publishing',
    stage: 'publishing',
    retry: publishRetry,
    maxConcurrent: 4,
    deadLetterOnFatal: true,
  },
  analytics: {
    name: 'analytics',
    stage: 'analytics',
    retry: { maxAttempts: 999, backoffInitialMs: 300_000, backoffMaxMs: 300_000, jitterPct: 10 },
    maxConcurrent: 8,
    deadLetterOnFatal: false,
  },
  optimization: {
    name: 'optimization',
    stage: 'optimization',
    retry: cpuRetry,
    maxConcurrent: 2,
    deadLetterOnFatal: false,
  },
  'dead-letter': {
    name: 'dead-letter',
    stage: null,
    retry: { maxAttempts: 0, backoffInitialMs: 0, backoffMaxMs: 0, jitterPct: 0 },
    maxConcurrent: 1,
    deadLetterOnFatal: false,
  },
};

export const ALL_QUEUES: QueueName[] = Object.keys(QUEUE_TOPOLOGY) as QueueName[];
