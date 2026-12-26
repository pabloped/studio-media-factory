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
              // The queue retries an error that says it can be retried, and
              // one it does not know, while the job has attempts left.
              const retryable = isAppError(error) ? error.retryable : true;
              const attemptsLeft = ctx.job.maxAttempts - ctx.job.attempt;
              const willRetry = retryable && attemptsLeft > 0;
              runtime.logger.error(
                {
                  queue,
                  message,
                  errorClass: cls,
                  willRetry,
                  attempt: ctx.job.attempt,
                  maxAttempts: ctx.job.maxAttempts,
                },
                'stage worker failed',
              );
              // The job says what happened to this attempt. While the queue
              // will try again it is `retrying`, with the error, so that
              // whoever follows the run sees why it takes long. On the last
              // attempt it is `failed`: before, a job whose retries ran out
              // stayed `running` for ever, and the run never ended.
              if (renderJobId) {
                if (willRetry) {
                  await runtime.pipeline.markRetrying(renderJobId, { message, class: cls });
                } else {
                  await runtime.pipeline.markFailed(renderJobId, { message, class: cls });
                }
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
