import type { Runtime } from '@aivg/runtime';
import { registerAnalyticsWorker } from './analytics.js';
import { registerCompositeWorker } from './composite.js';
import { registerIdeaWorker } from './idea.js';
import { registerIdentityWorker } from './identity.js';
import { registerImageWorker } from './image.js';
import { registerLipsyncWorker } from './lipsync.js';
import { registerOptimizationWorker } from './optimization.js';
import { registerPublishWorker } from './publish.js';
import { registerReviewWorker } from './review.js';
import { registerScriptWorker } from './script.js';
import { registerSubtitleWorker } from './subtitle.js';
import { registerVideoWorker } from './video.js';
import { registerVoiceWorker } from './voice.js';

/**
 * Register every stage worker against the runtime's job bus. Each worker is a
 * pure consumer: it pulls from a single queue, calls adapters via the router
 * (no direct vendor SDK), persists outputs through the repositories, and emits
 * audit log entries. New stages register here.
 */
export function registerAllWorkers(runtime: Runtime): void {
  registerIdeaWorker(runtime);
  registerScriptWorker(runtime);
  registerImageWorker(runtime);
  registerIdentityWorker(runtime);
  registerVoiceWorker(runtime);
  registerVideoWorker(runtime);
  registerLipsyncWorker(runtime);
  registerSubtitleWorker(runtime);
  registerCompositeWorker(runtime);
  registerReviewWorker(runtime);
  registerPublishWorker(runtime);
  registerAnalyticsWorker(runtime);
  registerOptimizationWorker(runtime);
}
