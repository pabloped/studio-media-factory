import { newPrefixedId, type ErrorClass, type Logger } from '@aivg/core';
import type {
  AssetId,
  AuditAction,
  AuditLogRepository,
  PersonaId,
  PipelineRunId,
  PipelineStage,
  RenderJob,
  RenderJobRepository,
  ReviewMode,
  ReviewTaskRepository,
  ScriptId,
  TenantId,
} from '@aivg/domain';
import type { JobBus, QueueName } from '@aivg/queue';

const STAGE_TO_QUEUE: Record<PipelineStage, QueueName | null> = {
  idea: 'idea-generation',
  script: 'script-generation',
  image: 'image-generation',
  identity: 'identity-validation',
  voice: 'voice-generation',
  video: 'video-generation',
  lipsync: 'lipsync-render',
  subtitle: 'subtitle',
  composite: 'composite-render',
  review: 'review',
  publishing: 'publishing',
  analytics: 'analytics',
  optimization: 'optimization',
};

export interface EnqueueStageInput<P> {
  stage: PipelineStage;
  payload: P;
  pipelineRunId: PipelineRunId;
  tenantId: TenantId;
  personaId?: PersonaId;
  correlationId?: string;
  delayMs?: number;
}

export interface PipelineDeps {
  jobBus: JobBus;
  renderJobs: RenderJobRepository;
  reviewTasks: ReviewTaskRepository;
  audit: AuditLogRepository;
  logger: Logger;
}

/**
 * Thin orchestration helper used by both API (to start runs) and workers (to
 * advance them). Persists a RenderJob row per stage transition and enqueues
 * the appropriate queue. Workers self-chain by calling `advance` on success.
 */
export class Pipeline {
  constructor(private readonly deps: PipelineDeps) {}

  async enqueueStage<P>(input: EnqueueStageInput<P>): Promise<RenderJob> {
    const queue = STAGE_TO_QUEUE[input.stage];
    if (!queue) throw new Error(`No queue mapped for stage ${input.stage}`);
    const job: RenderJob = {
      id: newPrefixedId('rj'),
      pipelineRunId: input.pipelineRunId,
      stage: input.stage,
      status: 'queued',
      inputJson: input.payload as unknown as Record<string, unknown>,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    await this.deps.renderJobs.create(job);
    await this.deps.jobBus.enqueue(queue, {
      type: `${input.stage}.run`,
      payload: { renderJobId: job.id, pipelineRunId: input.pipelineRunId, ...(input.payload as object) },
      pipelineRunId: input.pipelineRunId,
      stage: input.stage,
      ...(input.correlationId !== undefined && { correlationId: input.correlationId }),
      ...(input.delayMs !== undefined && { delayMs: input.delayMs }),
    });
    return job;
  }

  async markRunning(renderJobId: string, vendor?: string, model?: string): Promise<void> {
    const job = await this.deps.renderJobs.findById(renderJobId);
    if (!job) return;
    await this.deps.renderJobs.update({
      ...job,
      status: 'running',
      attempts: job.attempts + 1,
      ...(vendor !== undefined && { vendor }),
      ...(model !== undefined && { model }),
      startedAt: new Date().toISOString(),
    });
  }

  async markSucceeded(renderJobId: string, outputAssetId?: AssetId): Promise<void> {
    const job = await this.deps.renderJobs.findById(renderJobId);
    if (!job) return;
    await this.deps.renderJobs.update({
      ...job,
      status: 'succeeded',
      ...(outputAssetId !== undefined && { outputAssetId }),
      finishedAt: new Date().toISOString(),
    });
  }

  /**
   * An attempt failed and the queue will make another. The job keeps the
   * error, so that whoever follows the run sees why it takes long.
   */
  async markRetrying(
    renderJobId: string,
    error: { message: string; class: ErrorClass },
  ): Promise<void> {
    const job = await this.deps.renderJobs.findById(renderJobId);
    if (!job) return;
    await this.deps.renderJobs.update({
      ...job,
      status: 'retrying',
      lastError: {
        message: error.message,
        class: error.class,
        attemptedAt: new Date().toISOString(),
      },
    });
  }

  async markFailed(renderJobId: string, error: { message: string; class: ErrorClass }): Promise<void> {
    const job = await this.deps.renderJobs.findById(renderJobId);
    if (!job) return;
    await this.deps.renderJobs.update({
      ...job,
      status: 'failed',
      lastError: {
        message: error.message,
        class: error.class,
        attemptedAt: new Date().toISOString(),
      },
      finishedAt: new Date().toISOString(),
    });
  }

  async createReviewTask(input: {
    assetId: AssetId;
    stage: PipelineStage;
    note?: string;
  }): Promise<void> {
    const task = await this.deps.reviewTasks.create({
      id: newPrefixedId('rev'),
      assetId: input.assetId,
      stage: input.stage,
      status: 'pending',
      ...(input.note !== undefined && { reviewerNote: input.note }),
      createdAt: new Date().toISOString(),
    });
    this.deps.logger.info({ taskId: task.id, stage: input.stage }, 'review task created');
  }

  async audit(
    tenantId: TenantId,
    actorId: string,
    action: AuditAction,
    subjectType: string,
    subjectId: string,
    detail: Record<string, unknown> = {},
  ): Promise<void> {
    await this.deps.audit.append({
      id: newPrefixedId('al'),
      tenantId,
      actorId: actorId === 'system' ? 'system' : actorId,
      action,
      subjectType,
      subjectId,
      detail,
      createdAt: new Date().toISOString(),
    });
  }
}

export function defaultReviewMode(stage: PipelineStage): ReviewMode {
  // Conservative default: anything visible to humans goes through review.
  switch (stage) {
    case 'image':
    case 'video':
    case 'composite':
      return 'auto-if-confident';
    case 'script':
      return 'auto';
    case 'publishing':
      return 'manual';
    default:
      return 'auto';
  }
}

export function startPipelineRun(): PipelineRunId {
  return newPrefixedId('r');
}

export type StartFromScriptInput = {
  scriptId: ScriptId;
  pipelineRunId: PipelineRunId;
  tenantId: TenantId;
  personaId: PersonaId;
};
