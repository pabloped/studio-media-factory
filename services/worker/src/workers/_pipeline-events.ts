import type {
  AudioAsset,
  ImageAsset,
  PersonaId,
  PipelineRunId,
  Script,
  TenantId,
  VideoAsset,
} from '@aivg/domain';
import type { Runtime } from '@aivg/runtime';

/**
 * Event-driven pipeline orchestration.
 *
 * The original pipeline enqueued composite + subtitle from the
 * /render-jobs route with hardcoded delays, then those workers threw
 * `TransientError` until the upstream assets appeared. The bus retried
 * with exponential backoff. That works for tight short-form runs but
 * breaks on long-form (10 shots × 75 s = 12 min image gen) because
 * `subtitle` exhausts its retry budget before `composite` even has the
 * chance to start.
 *
 * The new model: each worker, upon completing successfully, fires the
 * downstream stage **only when its inputs are ready**. Composite is
 * enqueued exactly once (idempotency check inside the worker). Subtitle
 * is enqueued by composite. No more `delayMs` guessing.
 *
 * Triggers:
 *   - identity worker  → after marking image validated → maybeComposite()
 *   - image worker     → after its last image, only for a script made
 *                        without the face (no identity check) → maybeComposite()
 *   - voice worker     → after creating audio asset    → maybeComposite()
 *   - composite worker → after creating composite mp4  → enqueue subtitle
 */

export interface MaybeCompositeInput {
  tenantId: TenantId;
  personaId: PersonaId;
  pipelineRunId: PipelineRunId;
  /** Optional script id — if provided, used to determine expected shot
   *  count for long-form. When absent, we fall back to "any 1 image". */
  scriptId?: string;
  /** The render-job id of the worker calling this helper. Excluded
   *  from the "is anything still pending?" check so the calling
   *  worker doesn't see itself as in-flight (it's about to succeed
   *  the moment its function returns). Without this exclusion the
   *  caller would always see itself as `running` and skip the enqueue. */
  selfJobId?: string;
}

/**
 * Check if all upstream inputs for composite are ready, and if so enqueue
 * the composite stage. Idempotent — safe to call multiple times; the
 * composite worker also guards against re-entry via the existing
 * VideoAsset stage='composite' check.
 *
 * Conditions to enqueue:
 *   1. At least one AudioAsset exists for the run
 *   2. The right number of validated ImageAssets exist:
 *      - long-form (script.structure.shots.length > 0):
 *          require validated images count >= shots length
 *      - short-form: require >= 1 validated image
 *   3. No composite VideoAsset already exists for the run (idempotency)
 *
 * Returns true if composite was enqueued (or already enqueued/completed),
 * false if upstream isn't ready yet.
 */
export async function maybeEnqueueComposite(
  rt: Runtime,
  input: MaybeCompositeInput,
): Promise<boolean> {
  const assets = await rt.persistence.assets.listByPipelineRun(input.pipelineRunId);

  // Idempotency: composite already done (or in-flight via existing job)
  const existingComposite = assets.find(
    (a): a is VideoAsset => a.type === 'video' && a.stage === 'composite',
  );
  if (existingComposite) return true;

  const audio = assets.find((a): a is AudioAsset => a.type === 'audio');
  if (!audio) return false;

  const validatedImages = assets.filter(
    (a): a is ImageAsset => a.type === 'image' && a.status === 'validated',
  );
  if (validatedImages.length === 0) return false;

  // Long-form: require ALL shots' images to be validated. Short-form: 1
  // is enough.
  let expectedShotCount = 1;
  if (input.scriptId) {
    const script: Script | null = await rt.persistence.scripts.findById(input.scriptId);
    if (script?.structure.shots && script.structure.shots.length > 0) {
      expectedShotCount = script.structure.shots.length;
    }
  } else {
    // No scriptId given — try to infer expectedShotCount by scanning the
    // image assets for a shotIndex-tagged set (multi-shot leaves
    // metadata.shotIndex). If we see any shotIndex, the highest +1 is
    // the expected count.
    const taggedShots = validatedImages
      .map((a) => a.metadata?.['shotIndex'])
      .filter((x): x is number => typeof x === 'number');
    if (taggedShots.length > 0) {
      expectedShotCount = Math.max(...taggedShots) + 1;
    }
  }

  // Also check pending image jobs — if image-generation is still
  // running for some shots, do NOT enqueue composite yet, even if the
  // count happens to match (race window during long-form).
  // Exclude `selfJobId` so the calling worker doesn't see itself as
  // in-flight; it's about to succeed the moment its function returns.
  const jobs = await rt.persistence.renderJobs.listByPipelineRun(input.pipelineRunId);
  const isPending = (j: { id: string; status: string }): boolean =>
    j.id !== input.selfJobId &&
    (j.status === 'queued' || j.status === 'running' || j.status === 'retrying');
  const imageJobsPending = jobs.some((j) => j.stage === 'image' && isPending(j));
  const identityJobsPending = jobs.some((j) => j.stage === 'identity' && isPending(j));
  // CRITICAL: also exclude when a composite job is already in flight.
  // The VideoAsset only lands AFTER ffmpeg finishes (which is slow),
  // and during that window N identity workers all see "no VideoAsset
  // yet" and each enqueue a new composite → N parallel ffmpegs racing
  // and producing 20+ corrupt mp4s. Checking the job table catches the
  // in-flight case the asset table can't.
  const compositeJobsPending = jobs.some((j) => j.stage === 'composite' && isPending(j));

  if (validatedImages.length < expectedShotCount) return false;
  if (imageJobsPending || identityJobsPending) return false;
  if (compositeJobsPending) {
    rt.logger.debug(
      { pipelineRunId: input.pipelineRunId },
      'pipeline: composite already in flight, skipping enqueue',
    );
    return true;
  }

  rt.logger.info(
    {
      pipelineRunId: input.pipelineRunId,
      validatedImages: validatedImages.length,
      expectedShotCount,
    },
    'pipeline: all inputs ready, enqueueing composite',
  );

  await rt.pipeline.enqueueStage({
    stage: 'composite',
    pipelineRunId: input.pipelineRunId,
    tenantId: input.tenantId,
    personaId: input.personaId,
    payload: {
      tenantId: input.tenantId,
      personaId: input.personaId,
      pipelineRunId: input.pipelineRunId,
      ...(input.scriptId !== undefined && { scriptId: input.scriptId }),
    },
  });
  return true;
}
