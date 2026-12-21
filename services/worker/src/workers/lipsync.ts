import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPrefixedId, TransientError } from '@aivg/core';
import type {
  Asset,
  AudioAsset,
  ImageAsset,
  PersonaId,
  PipelineRunId,
  TenantId,
  VideoAsset,
} from '@aivg/domain';
import { storageKey } from '@aivg/orchestrator';
import type { AvatarLipsyncProvider, StorageProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface LipsyncJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  pipelineRunId: PipelineRunId;
}

/**
 * Lipsync worker: takes the validated face image + the generated audio,
 * sends them to the lipsync provider (e.g. Wav2Lip), gets back an mp4
 * of the persona's face talking, persists it as a VideoAsset.
 *
 * The composite worker already prefers a VideoAsset over an ImageAsset
 * (`base = video ?? image`), so once this stage produces a VideoAsset
 * with stage='lipsync', composite picks it up automatically — no
 * downstream change needed.
 */
export function registerLipsyncWorker(runtime: Runtime): void {
  registerStageWorker<LipsyncJob>(runtime, 'lipsync-render', async (payload, rt) => {
    const assets = await rt.persistence.assets.listByPipelineRun(payload.pipelineRunId);
    const audio = assets.find((a): a is AudioAsset => a.type === 'audio');
    const image = assets.find(
      (a): a is ImageAsset => a.type === 'image' && a.status === 'validated',
    );

    // Throw transient when upstream isn't ready — same retry pattern as
    // composite (the previous version silently returned, which masked
    // the wait and made debugging harder).
    if (!audio) {
      throw new TransientError(
        `lipsync: no audio asset yet for run ${payload.pipelineRunId}; will retry`,
      );
    }
    if (!image) {
      throw new TransientError(
        `lipsync: no validated image asset yet for run ${payload.pipelineRunId}; will retry`,
      );
    }

    // Materialize image + audio to disk so the adapter can pass real
    // filesystem paths to the lipsync container (which mounts
    // multipart bytes; the adapter reads via readFile).
    const imageAbsPath = await materialize(image, rt, payload.pipelineRunId, 'image');
    const audioAbsPath = await materialize(audio, rt, payload.pipelineRunId, 'audio');

    const result = await rt.router.call<
      AvatarLipsyncProvider,
      { storagePath: string; durationMs: number; width: number; height: number; model: string }
    >(
      {
        capability: 'lipsync',
        context: {
          tenantId: payload.tenantId,
          personaId: payload.personaId,
          pipelineRunId: payload.pipelineRunId,
        },
      },
      async (adapter) =>
        adapter.renderTalkingHead({
          audioPath: audioAbsPath,
          identityImagePath: imageAbsPath,
          context: {
            tenantId: payload.tenantId,
            personaId: payload.personaId,
            pipelineRunId: payload.pipelineRunId,
          },
        }),
    );

    // Move the result mp4 into our storage layer so downstream stages
    // (composite, subtitle) can find it the same way as any other
    // asset. Adapter returns an absolute path on the host (Wav2Lip
    // writes via bind-mount); read it and put() into storage.
    const storage = rt.registry.get<StorageProvider>(
      'storage',
      rt.registry.fallbackChain('storage')[0] ?? 'mock',
    );
    const body = await readFile(result.data.storagePath);
    const key = storageKey({
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      stage: 'lipsync',
      filename: `${newPrefixedId('lip')}.mp4`,
    });
    await storage.put({ path: key, body, contentType: 'video/mp4' });

    const asset: VideoAsset = {
      id: newPrefixedId('a'),
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      type: 'video',
      stage: 'lipsync',
      status: 'generated',
      storagePath: key,
      mimeType: 'video/mp4',
      sizeBytes: body.length,
      source: { vendor: 'lipsync', model: result.data.model },
      metadata: {
        sourceImageAssetId: image.id,
        sourceAudioAssetId: audio.id,
      },
      // Audio drives the duration. Adapter best-effort estimates from
      // WAV header but the upstream AudioAsset.durationMs is canonical.
      durationMs: audio.durationMs,
      // Fall back to image dimensions when adapter can't ffprobe.
      // Wav2Lip preserves input dims so this is accurate.
      width: result.data.width || image.width,
      height: result.data.height || image.height,
      fps: 25,
      hasSubtitles: false,
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.assets.create(asset);
    await rt.pipeline.audit(
      payload.tenantId,
      'system',
      'asset.generated',
      'Asset',
      asset.id,
      { stage: 'lipsync' },
    );
  });
}

async function materialize(
  asset: Asset,
  rt: Runtime,
  pipelineRunId: PipelineRunId,
  kind: 'image' | 'audio',
): Promise<string> {
  const storage = rt.registry.get<StorageProvider>(
    'storage',
    rt.registry.fallbackChain('storage')[0] ?? 'mock',
  );
  const obj = await storage.get(asset.storagePath);
  const tmpDir = join(tmpdir(), 'aivg-lipsync', pipelineRunId);
  await mkdir(tmpDir, { recursive: true });
  const ext = kind === 'image'
    ? asset.mimeType.includes('png') ? 'png'
      : asset.mimeType.includes('webp') ? 'webp'
      : 'jpg'
    : 'wav';
  const absPath = join(tmpDir, `${asset.id}.${ext}`);
  await writeFile(absPath, obj.body);
  return absPath;
}
