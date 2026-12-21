import type { Runtime } from '@aivg/runtime';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface ReviewJob extends BaseJobPayload {
  assetId: string;
  stage: string;
}

/**
 * The `review` queue is currently a no-op consumer; real review tasks are
 * created synchronously by upstream workers. The queue exists so a future
 * dispatcher can fan out shadow-review samples or external compliance pings.
 */
export function registerReviewWorker(runtime: Runtime): void {
  registerStageWorker<ReviewJob>(runtime, 'review', async (payload, rt) => {
    rt.logger.info({ assetId: payload.assetId, stage: payload.stage }, 'review dispatch noop');
  });
}
