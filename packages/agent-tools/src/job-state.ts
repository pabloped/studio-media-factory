/** One stage of a run, as `GET /render-jobs/:id` returns it. */
export interface JobStage {
  stage: string;
  status: string;
  attempts?: number;
  outputAssetId?: string;
  /** When the job was queued, taken by a worker and ended. ISO dates. */
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  /** Why its last attempt that failed did. */
  lastError?: { message: string; attemptedAt?: string };
}

/** Where a run that has not ended is. */
export interface JobProgress {
  /** The stage the run is in. */
  stage: string;
  /** How many jobs of that stage have ended well, and how many there are so far. */
  done: number;
  total: number;
  /** Whether the job it is on has been taken by a worker or waits for its turn. */
  current: 'running' | 'waiting';
  /** For how long, in seconds. Missing when the app did not say when. */
  currentForSec?: number;
  /**
   * How many images are made so far. Only in the image stage, when one job
   * makes every image of the run: `done` and `total` then count that one job
   * and say nothing about the images.
   */
  imagesDone?: number;
  /**
   * How many attempts of the current job have failed, when any has. The app
   * tries a job again by itself, a few times, with a longer wait each time.
   */
  failedAttempts?: number;
  /** Why the last of them failed. */
  lastError?: string;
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
  /**
   * Seconds since the run was started, or how long it took once it has ended.
   * Missing when the app did not say when its jobs were queued.
   */
  elapsedSec?: number;
  /** Only while the run is running. */
  progress?: JobProgress;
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
 *
 * A run that has not ended also says how far it is: the stage it is in, how
 * many jobs of that stage are done, how many images are made so far, and for
 * how long the current job has been running. That is all the app knows. It
 * cannot see inside one image, so there is no percentage of it.
 */
export function summarizeJob(
  pipelineRunId: string,
  stages: readonly JobStage[],
  now: number = Date.now(),
  /** How many images of the run are stored, when the app says it. */
  imagesStored?: number,
): JobSummary {
  const summary = decide(pipelineRunId, stages);
  const elapsedSec = elapsedOf(stages, summary.state === 'running', now);
  const timed = { ...summary, ...(elapsedSec !== undefined && { elapsedSec }) };
  if (summary.state !== 'running') return timed;
  const progress = progressOf(stages, now, imagesStored);
  if (!progress) return timed;
  return { ...timed, progress, message: `${describeProgress(progress)} ${NOT_FINISHED}` };
}

function decide(pipelineRunId: string, stages: readonly JobStage[]): JobSummary {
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
          message: `The captions stage failed. The video without captions was made: list_assets shows it. ${reasonOf(
            stages.find((s) => s.stage === 'subtitle' && STOPPED.has(s.status)) as JobStage,
          )}`,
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
        message: `The ${stopped.stage} stage ${describeStopped(stopped.status)}, so no video was made. ${reasonOf(stopped)}`,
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
        message: `The ${stopped.stage} stage ${describeStopped(stopped.status)}. ${reasonOf(stopped)}`,
      };
    }
    // The image stage queues one identity check per image before it ends.
    // Only a script can ask for images without the face, and a script is
    // always a video, so a run of images alone always has its checks.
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

const NOT_FINISHED = 'Not finished yet: call wait_for_job again.';

/** An error of the app, cut to what a model needs to tell what went wrong. */
function shortError(message: string): string {
  const line = message.replace(/\s+/g, ' ').trim();
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
}

/** Why a stage that will not run again stopped. */
function reasonOf(stage: JobStage): string {
  return stage.lastError
    ? `Its error: ${shortError(stage.lastError.message)}`
    : 'The log of the app has the reason.';
}

function stillRunning(stage: string | undefined): string {
  const where = stage ? `Working on the ${stage} stage. ` : '';
  return `${where}${NOT_FINISHED}`;
}

const ENDED = (status: string): boolean => status === 'succeeded' || STOPPED.has(status);

function secondsBetween(from: string | undefined, to: number): number | undefined {
  if (from === undefined) return undefined;
  const start = Date.parse(from);
  if (Number.isNaN(start)) return undefined;
  return Math.max(0, Math.round((to - start) / 1000));
}

/** From the first job queued until now, or until the last one ended. */
function elapsedOf(stages: readonly JobStage[], running: boolean, now: number): number | undefined {
  const starts = stages.map((s) => Date.parse(s.createdAt ?? '')).filter((t) => !Number.isNaN(t));
  if (starts.length === 0) return undefined;
  const ends = stages.map((s) => Date.parse(s.finishedAt ?? '')).filter((t) => !Number.isNaN(t));
  const end = running || ends.length === 0 ? now : Math.max(...ends);
  return Math.max(0, Math.round((end - Math.min(...starts)) / 1000));
}

function progressOf(
  stages: readonly JobStage[],
  now: number,
  imagesStored: number | undefined,
): JobProgress | undefined {
  const current = stages.find((s) => !ENDED(s.status));
  if (!current) return undefined;
  const sameStage = stages.filter((s) => s.stage === current.stage);
  // A job a worker has taken, before one that waits for its turn.
  const taken = sameStage.find((s) => s.status === 'running') ?? current;
  const isRunning = taken.status === 'running';
  const currentForSec = secondsBetween(isRunning ? taken.startedAt : taken.createdAt, now);
  // One image job makes all the images of a run. The app says how many are
  // stored. An app that does not say it queues one identity check as each
  // image is finished, so the checks count the images, but only in a run
  // that uses the persona's face: without the face there are no checks.
  const oneImageJob = current.stage === 'image' && sameStage.length === 1;
  const imagesDone = imagesStored ?? stages.filter((s) => s.stage === 'identity').length;
  return {
    stage: current.stage,
    done: sameStage.filter((s) => s.status === 'succeeded').length,
    total: sameStage.length,
    current: isRunning ? 'running' : 'waiting',
    ...(currentForSec !== undefined && { currentForSec }),
    ...(oneImageJob && { imagesDone }),
    ...failuresOf(taken),
  };
}

/**
 * The attempts of a job that failed so far. `attempts` counts the attempts
 * that were started: a job that waits to be tried again has failed all of
 * them, and one that is running has failed all but the one it is on.
 */
function failuresOf(job: JobStage): Pick<JobProgress, 'failedAttempts' | 'lastError'> {
  const started = job.attempts ?? 0;
  const failed = job.status === 'retrying' ? started : started - 1;
  if (failed < 1) return {};
  return {
    failedAttempts: failed,
    ...(job.lastError && { lastError: shortError(job.lastError.message) }),
  };
}

function describeProgress(progress: JobProgress): string {
  const many = progress.total > 1;
  const counted = many
    ? `: ${progress.done} of ${progress.total} done`
    : progress.imagesDone !== undefined
      ? `: ${describeImages(progress.imagesDone)}`
      : '';
  const time = progress.currentForSec !== undefined ? formatDuration(progress.currentForSec) : '';
  const subject = many ? 'The current one' : 'It';
  const doing =
    progress.current === 'running'
      ? `${subject} has been running${time ? ` for ${time}` : ''}.`
      : `${subject} is waiting for its turn${time ? `, for ${time} now` : ''}.`;
  return `Working on the ${progress.stage} stage${counted}. ${doing}${describeFailures(progress)}`;
}

/**
 * What to say when the current job has failed before. The app retries it a
 * few times; whether to keep waiting is for the reader to decide, from the
 * error: one about the content of the script comes back at every attempt.
 */
function describeFailures(progress: JobProgress): string {
  if (progress.failedAttempts === undefined) return '';
  const times = progress.failedAttempts === 1 ? 'once' : `${progress.failedAttempts} times`;
  const why = progress.lastError ? ` Its last error: ${progress.lastError}` : '';
  return ` This job has failed ${times} and the app is trying it again.${why} If the same error comes back it will not go away by itself: stop waiting and report it.`;
}

function describeImages(count: number): string {
  if (count === 0) return 'no image done yet';
  return `${count} ${count === 1 ? 'image' : 'images'} done so far`;
}

/** 45 → "45 s", 130 → "2 min 10 s". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} min${rest > 0 ? ` ${rest} s` : ''}`;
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
