/** One stage of a run, as `GET /render-jobs/:id` returns it. */
export interface JobStage {
  stage: string;
  status: string;
  attempts?: number;
  outputAssetId?: string;
}

export type JobState = 'unknown' | 'running' | 'succeeded' | 'failed';

export interface JobSummary {
  pipelineRunId: string;
  /** What the run produces, told from its stages. */
  kind: 'video' | 'image' | 'other';
  state: JobState;
  /** One sentence for the model: what the state means and what to do next. */
  message: string;
  /** How many jobs of each stage are in each status, in the order they started. */
  stages: Array<{ stage: string; status: string; count: number }>;
}

/** A job in one of these will not run again. */
const STOPPED = new Set(['failed', 'dead_letter', 'cancelled']);

/**
 * Stages that belong to a video run. A run that has none of them only makes
 * images.
 */
const VIDEO_STAGES = new Set(['voice', 'lipsync', 'composite', 'subtitle']);

/**
 * Decide whether a run has finished.
 *
 * The app does not store one status for a run, only one per stage, and the
 * stages do not all exist from the start: each one is queued by the stage
 * before it, while that stage is still running. So "every stage so far has
 * succeeded" is true in the middle of a run too, and the rule has to name
 * the stage that ends each kind of run:
 *
 * - Images: `image`, then one `identity` check for each image.
 * - Video: `image` and `voice`, then `identity`, then `composite`, then
 *   `subtitle` unless the script turned captions off. `lipsync` is optional
 *   and its failure does not stop the video.
 */
export function summarizeJob(pipelineRunId: string, stages: readonly JobStage[]): JobSummary {
  const counts = countStages(stages);
  const base = { pipelineRunId, stages: counts };

  if (stages.length === 0) {
    return {
      ...base,
      kind: 'other',
      state: 'unknown',
      message:
        'The app has no stages for this id. Check that it is the pipelineRunId a tool returned.',
    };
  }

  const statusesOf = (stage: string): string[] =>
    stages.filter((s) => s.stage === stage).map((s) => s.status);
  const allSucceeded = (statuses: string[]): boolean =>
    statuses.length > 0 && statuses.every((s) => s === 'succeeded');
  const firstStopped = (names: string[]): JobStage | undefined =>
    stages.find((s) => names.includes(s.stage) && STOPPED.has(s.status));

  if (stages.some((s) => VIDEO_STAGES.has(s.stage))) {
    const kind = 'video' as const;
    const subtitle = statusesOf('subtitle');
    const composite = statusesOf('composite');

    if (subtitle.length > 0) {
      if (allSucceeded(subtitle)) {
        return { ...base, kind, state: 'succeeded', message: VIDEO_READY };
      }
      if (subtitle.some((s) => STOPPED.has(s))) {
        return {
          ...base,
          kind,
          state: 'failed',
          message:
            'The captions stage failed. The video without captions was made: list_assets shows it.',
        };
      }
      return { ...base, kind, state: 'running', message: stillRunning('subtitle') };
    }

    const stopped = firstStopped(['image', 'voice', 'identity', 'composite']);
    if (stopped) {
      return {
        ...base,
        kind,
        state: 'failed',
        message: `The ${stopped.stage} stage ${describeStopped(stopped.status)}, so no video was made. The log of the app has the reason.`,
      };
    }
    // The composite stage queues the captions stage before it ends. If it
    // has succeeded and there is no captions stage, captions are off.
    if (allSucceeded(composite)) {
      return { ...base, kind, state: 'succeeded', message: VIDEO_READY };
    }
    return { ...base, kind, state: 'running', message: stillRunning(currentStage(stages)) };
  }

  if (stages.some((s) => s.stage === 'image' || s.stage === 'identity')) {
    const kind = 'image' as const;
    const stopped = firstStopped(['image', 'identity']);
    if (stopped) {
      return {
        ...base,
        kind,
        state: 'failed',
        message: `The ${stopped.stage} stage ${describeStopped(stopped.status)}. The log of the app has the reason.`,
      };
    }
    // The image stage queues one identity check per image before it ends.
    if (allSucceeded(statusesOf('image')) && allSucceeded(statusesOf('identity'))) {
      return {
        ...base,
        kind,
        state: 'succeeded',
        message: 'The images are ready. Call list_assets with this pipelineRunId to get them.',
      };
    }
    return { ...base, kind, state: 'running', message: stillRunning(currentStage(stages)) };
  }

  const kind = 'other' as const;
  const stopped = stages.find((s) => STOPPED.has(s.status));
  if (stopped) {
    return {
      ...base,
      kind,
      state: 'failed',
      message: `The ${stopped.stage} stage ${describeStopped(stopped.status)}.`,
    };
  }
  if (stages.every((s) => s.status === 'succeeded')) {
    return { ...base, kind, state: 'succeeded', message: 'Every stage has finished.' };
  }
  return { ...base, kind, state: 'running', message: stillRunning(currentStage(stages)) };
}

const VIDEO_READY =
  'The video is ready. Call list_assets with this pipelineRunId and type "video" to get it.';

function stillRunning(stage: string | undefined): string {
  const where = stage ? `Working on the ${stage} stage. ` : '';
  return `${where}Not finished yet: call wait_for_job again.`;
}

function describeStopped(status: string): string {
  if (status === 'cancelled') return 'was cancelled';
  return 'failed';
}

/** The first stage that has not ended, to tell the model where the run is. */
function currentStage(stages: readonly JobStage[]): string | undefined {
  return stages.find((s) => s.status !== 'succeeded' && !STOPPED.has(s.status))?.stage;
}

function countStages(stages: readonly JobStage[]): JobSummary['stages'] {
  const counts: JobSummary['stages'] = [];
  for (const { stage, status } of stages) {
    const existing = counts.find((c) => c.stage === stage && c.status === status);
    if (existing) existing.count += 1;
    else counts.push({ stage, status, count: 1 });
  }
  return counts;
}
