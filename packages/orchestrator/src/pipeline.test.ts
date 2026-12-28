import { createLogger } from '@aivg/core';
import type {
  AuditLogEntry,
  AuditLogRepository,
  RenderJob,
  RenderJobRepository,
  ReviewTask,
  ReviewTaskRepository,
} from '@aivg/domain';
import type { EnqueueOptions, JobBus, QueueName } from '@aivg/queue';
import { beforeEach, describe, expect, it } from 'vitest';
import { Pipeline, defaultReviewMode } from './pipeline.js';
import { storageKey } from './storage-keys.js';

describe('Pipeline', () => {
  let jobs: RenderJob[];
  let reviews: ReviewTask[];
  let audit: AuditLogEntry[];
  let enqueued: Array<{ queue: QueueName; options: EnqueueOptions }>;
  let pipeline: Pipeline;

  beforeEach(() => {
    jobs = [];
    reviews = [];
    audit = [];
    enqueued = [];
    const renderJobs: RenderJobRepository = {
      create: async (job) => (jobs.push(job), job),
      findById: async (id) => jobs.find((j) => j.id === id) ?? null,
      listByPipelineRun: async (runId) => jobs.filter((j) => j.pipelineRunId === runId),
      update: async (job) => {
        jobs[jobs.findIndex((j) => j.id === job.id)] = job;
        return job;
      },
    };
    const reviewTasks = {
      create: async (task: ReviewTask) => (reviews.push(task), task),
    } as unknown as ReviewTaskRepository;
    const auditLog = {
      append: async (entry: AuditLogEntry) => (audit.push(entry), entry),
    } as unknown as AuditLogRepository;
    const jobBus = {
      enqueue: async (queue: QueueName, options: EnqueueOptions) => {
        enqueued.push({ queue, options });
        return { jobId: 'j_1' };
      },
    } as unknown as JobBus;
    pipeline = new Pipeline({
      jobBus,
      renderJobs,
      reviewTasks,
      audit: auditLog,
      logger: createLogger({ service: 'test', level: 'fatal' }),
    });
  });

  it('records a stage as queued and puts it on the queue of that stage', async () => {
    const job = await pipeline.enqueueStage({
      stage: 'image',
      pipelineRunId: 'r_1',
      tenantId: 't_1',
      personaId: 'p_1',
      correlationId: 'c_1',
      delayMs: 500,
      payload: { prompt: 'a lighthouse', count: 2 },
    });

    expect(job).toMatchObject({
      pipelineRunId: 'r_1',
      stage: 'image',
      status: 'queued',
      attempts: 0,
      inputJson: { prompt: 'a lighthouse', count: 2 },
    });
    expect(jobs).toEqual([job]);
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      queue: 'image-generation',
      options: {
        type: 'image.run',
        pipelineRunId: 'r_1',
        stage: 'image',
        correlationId: 'c_1',
        delayMs: 500,
        payload: { renderJobId: job.id, pipelineRunId: 'r_1', prompt: 'a lighthouse', count: 2 },
      },
    });
  });

  it.each([
    ['idea', 'idea-generation'],
    ['script', 'script-generation'],
    ['identity', 'identity-validation'],
    ['voice', 'voice-generation'],
    ['lipsync', 'lipsync-render'],
    ['composite', 'composite-render'],
    ['subtitle', 'subtitle'],
    ['publishing', 'publishing'],
  ] as const)('sends the %s stage to the %s queue', async (stage, queue) => {
    await pipeline.enqueueStage({ stage, pipelineRunId: 'r_1', tenantId: 't_1', payload: {} });
    expect(enqueued[0]!.queue).toBe(queue);
  });

  it('follows a job through running, succeeded and failed', async () => {
    const job = await pipeline.enqueueStage({
      stage: 'voice',
      pipelineRunId: 'r_1',
      tenantId: 't_1',
      payload: {},
    });

    await pipeline.markRunning(job.id, 'local-xtts', 'xtts-v2');
    expect(jobs[0]).toMatchObject({
      status: 'running',
      attempts: 1,
      vendor: 'local-xtts',
      model: 'xtts-v2',
    });
    expect(jobs[0]!.startedAt).toBeDefined();

    await pipeline.markRunning(job.id);
    expect(jobs[0]).toMatchObject({ attempts: 2, vendor: 'local-xtts' });

    await pipeline.markSucceeded(job.id, 'a_1');
    expect(jobs[0]).toMatchObject({ status: 'succeeded', outputAssetId: 'a_1' });
    expect(jobs[0]!.finishedAt).toBeDefined();

    await pipeline.markFailed(job.id, { message: 'XTTS is down', class: 'Transient' });
    expect(jobs[0]).toMatchObject({
      status: 'failed',
      lastError: { message: 'XTTS is down', class: 'Transient' },
    });
  });

  it('keeps the error of an attempt that failed, while the job is tried again', async () => {
    const job = await pipeline.enqueueStage({
      stage: 'composite',
      pipelineRunId: 'r_1',
      tenantId: 't_1',
      payload: {},
    });
    await pipeline.markRunning(job.id);
    await pipeline.markRetrying(job.id, { message: 'ffmpeg failed', class: 'Transient' });
    expect(jobs[0]).toMatchObject({
      status: 'retrying',
      attempts: 1,
      lastError: { message: 'ffmpeg failed', class: 'Transient' },
    });
    // Not ended: the queue has the job, and will run it again.
    expect(jobs[0]!.finishedAt).toBeUndefined();

    // The next attempt counts, and the error of the one before stays.
    await pipeline.markRunning(job.id);
    expect(jobs[0]).toMatchObject({
      status: 'running',
      attempts: 2,
      lastError: { message: 'ffmpeg failed' },
    });
  });

  it('does nothing for a job it does not know', async () => {
    await pipeline.markRunning('rj_missing');
    await pipeline.markRetrying('rj_missing', { message: 'x', class: 'Transient' });
    await pipeline.markSucceeded('rj_missing');
    await pipeline.markFailed('rj_missing', { message: 'x', class: 'Fatal' });
    expect(jobs).toEqual([]);
  });

  it('creates a review as pending, with its note', async () => {
    await pipeline.createReviewTask({ assetId: 'a_1', stage: 'composite', note: 'Ready.' });
    await pipeline.createReviewTask({ assetId: 'a_2', stage: 'image' });
    expect(reviews[0]).toMatchObject({
      assetId: 'a_1',
      stage: 'composite',
      status: 'pending',
      reviewerNote: 'Ready.',
    });
    expect(reviews[1]).not.toHaveProperty('reviewerNote');
  });

  it('writes an audit entry with who did what to what', async () => {
    await pipeline.audit('t_1', 'operator', 'script.approved', 'Script', 's_1', { by: 'hand' });
    await pipeline.audit('t_1', 'system', 'asset.generated', 'Asset', 'a_1');
    expect(audit[0]).toMatchObject({
      tenantId: 't_1',
      actorId: 'operator',
      action: 'script.approved',
      subjectType: 'Script',
      subjectId: 's_1',
      detail: { by: 'hand' },
    });
    expect(audit[1]).toMatchObject({ actorId: 'system', detail: {} });
    expect(audit[0]!.id).not.toBe(audit[1]!.id);
  });
});

describe('defaultReviewMode', () => {
  it('asks a person for what will be published', () => {
    expect(defaultReviewMode('publishing')).not.toBe('auto');
  });
  it('has a mode for every stage', () => {
    for (const stage of [
      'idea',
      'script',
      'image',
      'voice',
      'video',
      'composite',
      'publishing',
    ] as const) {
      expect(['auto', 'auto-if-confident', 'manual', 'block']).toContain(defaultReviewMode(stage));
    }
  });
});

describe('storageKey', () => {
  it('builds the same path for the same job, so a retry overwrites its own file', () => {
    const input = {
      tenantId: 't_1',
      personaId: 'p_1',
      pipelineRunId: 'r_1',
      stage: 'image' as const,
      filename: 'img_0.png',
    };
    expect(storageKey(input)).toBe('tenants/t_1/personas/p_1/r_1/image/img_0.png');
    expect(storageKey(input)).toBe(storageKey({ ...input }));
    expect(storageKey({ ...input, pipelineRunId: 'r_2' })).not.toBe(storageKey(input));
  });
});
