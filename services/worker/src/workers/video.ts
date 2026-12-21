import { newPrefixedId, NotFoundError } from '@aivg/core';
import type {
  PersonaId,
  PipelineRunId,
  ScriptId,
  TenantId,
  VideoAsset,
} from '@aivg/domain';
import { storageKey } from '@aivg/orchestrator';
import type { StorageProvider, VideoProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { materializeAssetBody } from './_asset-bytes.js';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface VideoJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  scriptId: ScriptId;
  pipelineRunId: PipelineRunId;
  mode?: 'text2video' | 'image2video' | 'lipsync_avatar';
}

export function registerVideoWorker(runtime: Runtime): void {
  registerStageWorker<VideoJob>(runtime, 'video-generation', async (payload, rt) => {
    const script = await rt.persistence.scripts.findById(payload.scriptId);
    if (!script) throw new NotFoundError(`Script not found: ${payload.scriptId}`);

    const result = await rt.router.call<VideoProvider, { storagePath: string; durationMs: number; width: number; height: number; fps: number; model: string }>(
      {
        capability: 'video',
        context: { tenantId: payload.tenantId, personaId: payload.personaId, pipelineRunId: payload.pipelineRunId },
      },
      async (adapter) => {
        const out = await adapter.generateFromPrompt({
          prompt: `${script.structure.hook}. ${script.structure.beats.join(' ')}`,
          durationSec: script.durationTargetSec,
          fps: 30,
          aspect: '9:16',
          context: { tenantId: payload.tenantId, personaId: payload.personaId, pipelineRunId: payload.pipelineRunId },
        });
        return { data: out.data, telemetry: out.telemetry };
      },
    );

    const key = storageKey({
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      stage: 'video',
      filename: `${newPrefixedId('vid')}.mp4`,
    });
    const storage = rt.registry.get<StorageProvider>(
      'storage',
      rt.registry.fallbackChain('storage')[0] ?? 'mock',
    );
    const body = await materializeAssetBody(result.data.storagePath);
    await storage.put({ path: key, body, contentType: 'video/mp4' });

    const asset: VideoAsset = {
      id: newPrefixedId('a'),
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      type: 'video',
      stage: 'video',
      status: 'generated',
      storagePath: key,
      mimeType: 'video/mp4',
      source: { vendor: 'video', model: result.data.model },
      metadata: { sourceUrl: result.data.storagePath },
      durationMs: result.data.durationMs,
      width: result.data.width,
      height: result.data.height,
      fps: result.data.fps,
      hasSubtitles: false,
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.assets.create(asset);
    await rt.pipeline.audit(payload.tenantId, 'system', 'asset.generated', 'Asset', asset.id, { stage: 'video' });
  });
}
