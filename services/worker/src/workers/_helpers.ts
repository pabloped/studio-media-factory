import { isAppError, withLogContext, type ErrorClass } from '@aivg/core';
import type { JobHandler, QueueName } from '@aivg/queue';
import type { Runtime } from '@aivg/runtime';

export interface BaseJobPayload extends Record<string, unknown> {
  renderJobId?: string;
  pipelineRunId?: string;
}

export function registerStageWorker<P extends BaseJobPayload>(
  runtime: Runtime,
  queue: QueueName,
  fn: (payload: P, runtime: Runtime) => Promise<void>,
): void {
  const handler: JobHandler<P> = async (payload, ctx) => {
    await new Promise<void>((resolve, reject) => {
      withLogContext(
        {
          ...(ctx.job.correlationId !== undefined && { correlationId: ctx.job.correlationId }),
          ...(ctx.job.pipelineRunId !== undefined && { pipelineRunId: ctx.job.pipelineRunId }),
          jobId: ctx.job.id,
        },
        () => {
          (async (): Promise<void> => {
            const renderJobId = payload.renderJobId;
            try {
              if (renderJobId) await runtime.pipeline.markRunning(renderJobId);
              await fn(payload, runtime);
              if (renderJobId) await runtime.pipeline.markSucceeded(renderJobId);
              resolve();
            } catch (error: unknown) {
              const cls: ErrorClass = isAppError(error) ? error.errorClass : 'Fatal';
              const message = error instanceof Error ? error.message : String(error);
              const isRetryable = cls === 'Transient' || cls === 'RateLimited';
              runtime.logger.error(
                { queue, message, errorClass: cls, willRetry: isRetryable },
                'stage worker failed',
              );
              // Only mark the RenderJob as `failed` for non-retryable errors.
              // Transient/RateLimited errors are expected to be retried by the
              // job bus; marking failed here would lock the RenderJob into a
              // misleading state while the bus is still re-running attempts.
              // If a subsequent retry succeeds, markSucceeded will overwrite.
              // If all retries exhaust → bus dead-letters; a DLQ listener
              // (not yet implemented) is the right place to mark failed
              // for that terminal case.
              if (renderJobId && !isRetryable) {
                await runtime.pipeline.markFailed(renderJobId, { message, class: cls });
              }
              reject(error);
            }
          })();
        },
      );
    });
  };
  runtime.jobBus.consume(queue, handler);
}
