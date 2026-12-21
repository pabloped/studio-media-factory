import { NotFoundError } from '@aivg/core';
import type { AssetId, ImageAsset, PersonaId, TenantId } from '@aivg/domain';
import type { FaceConsistencyProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { maybeEnqueueComposite } from './_pipeline-events.js';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface IdentityJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  assetId: AssetId;
  /** Forwarded from image worker so we can pass it to
   *  maybeEnqueueComposite — composite needs it to look up the
   *  expected shot count from Script.structure.shots. */
  scriptId?: string;
}

export function registerIdentityWorker(runtime: Runtime): void {
  registerStageWorker<IdentityJob>(runtime, 'identity-validation', async (payload, rt) => {
    const asset = (await rt.persistence.assets.findById(payload.assetId)) as ImageAsset | null;
    if (!asset) throw new NotFoundError(`Asset not found: ${payload.assetId}`);
    if (asset.type !== 'image') return;

    const result = await rt.router.call<FaceConsistencyProvider, { score: number }>(
      {
        capability: 'face-consistency',
        context: {
          tenantId: payload.tenantId,
          personaId: payload.personaId,
          pipelineRunId: asset.pipelineRunId,
          assetId: asset.id,
        },
      },
      async (adapter) => {
        const out = await adapter.score({
          imagePath: asset.storagePath,
          identityRefVector: new Array(128).fill(0),
          context: {
            tenantId: payload.tenantId,
            personaId: payload.personaId,
            pipelineRunId: asset.pipelineRunId,
          },
        });
        return { data: { score: out.data.score }, telemetry: out.telemetry };
      },
    );

    const updated: ImageAsset = {
      ...asset,
      identityScore: result.data.score,
      status: result.data.score >= rt.config.IDENTITY_SCORE_THRESHOLD ? 'validated' : 'rejected',
    };
    await rt.persistence.assets.update(updated);
    await rt.pipeline.audit(asset.tenantId, 'system', 'asset.validated', 'Asset', asset.id, {
      score: result.data.score,
      threshold: rt.config.IDENTITY_SCORE_THRESHOLD,
    });

    if (updated.status === 'rejected') {
      await rt.pipeline.createReviewTask({
        assetId: asset.id,
        stage: 'image',
        note: `Identity score ${result.data.score.toFixed(3)} below threshold ${rt.config.IDENTITY_SCORE_THRESHOLD}`,
      });
      // Don't try to fire composite — this image won't count toward
      // the validated set. The next identity completion (or voice) will.
      return;
    }

    // Event-driven trigger: this validated image might be the last
    // input composite was waiting on. Helper does the readiness check
    // (all expected shots validated + audio present + no in-flight
    // image/identity jobs) and enqueues composite once.
    await maybeEnqueueComposite(rt, {
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: asset.pipelineRunId,
      ...(payload.scriptId !== undefined && { scriptId: payload.scriptId }),
      ...(payload.renderJobId !== undefined && { selfJobId: payload.renderJobId }),
    });
  });
}
