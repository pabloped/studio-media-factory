import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPrefixedId, NotFoundError, TransientError } from '@aivg/core';
import type {
  Asset,
  AudioAsset,
  PersonaId,
  PipelineRunId,
  ScriptId,
  TenantId,
  VideoAsset,
} from '@aivg/domain';
import { storageKey } from '@aivg/orchestrator';
import type { StorageProvider, SubtitleProvider } from '@aivg/providers';
import { buildCuesFromText } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface SubtitleJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  pipelineRunId: PipelineRunId;
  scriptId: ScriptId;
}

/**
 * Subtitle worker: takes the composite VideoAsset + the script text +
 * the audio duration, builds caption cues with estimated timing (no
 * STT — script text is authoritative), and burns them into a new mp4.
 *
 * Produces a new VideoAsset (stage='subtitle', hasSubtitles=true). The
 * original composite stays in place — this is the user-facing final
 * deliverable.
 */
export function registerSubtitleWorker(runtime: Runtime): void {
  registerStageWorker<SubtitleJob>(runtime, 'subtitle', async (payload, rt) => {
    const assets = await rt.persistence.assets.listByPipelineRun(payload.pipelineRunId);
    const composite = assets.find(
      (a): a is VideoAsset => a.type === 'video' && a.stage === 'composite',
    );
    const audio = assets.find((a): a is AudioAsset => a.type === 'audio');

    // Subtitle stage was enqueued before composite/audio finished.
    // Throw transient so the job bus retries with backoff (same pattern
    // as composite waiting for image+audio).
    if (!composite) {
      throw new TransientError(
        `subtitle: no composite asset yet for run ${payload.pipelineRunId}; will retry`,
      );
    }
    if (!audio) {
      throw new TransientError(
        `subtitle: no audio asset yet for run ${payload.pipelineRunId}; will retry`,
      );
    }

    const script = await rt.persistence.scripts.findById(payload.scriptId);
    if (!script) throw new NotFoundError(`Script not found: ${payload.scriptId}`);

    const captionStyle = script.structure.captionStyle ?? 'classic';
    if (captionStyle === 'none') {
      rt.logger.info(
        { pipelineRunId: payload.pipelineRunId },
        'subtitle: captionStyle="none" — skipping (composite is the deliverable)',
      );
      return;
    }

    // ffmpeg needs filesystem paths. Materialize the composite mp4 to a
    // temp file (same trick composite.ts uses for image/audio).
    const compositeAbsPath = await materializeAsset(composite, rt, payload.pipelineRunId);

    // Branch on caption style:
    //  - classic: cheap path. Distribute script text across audio
    //    duration via buildCuesFromText. Burn via local-ffmpeg-subtitle.
    //  - tiktok-*: real STT via whisper to get word-level timing.
    //    Renders ASS karaoke with active-word highlight color matching
    //    the style suffix.
    let cues: Array<{ startMs: number; endMs: number; text: string }>;
    let preferredVendor: string;
    let styleTemplate: string | undefined;

    if (captionStyle === 'classic') {
      const text = [script.structure.hook, ...script.structure.beats, script.structure.cta]
        .filter((s): s is string => typeof s === 'string' && s.length > 0)
        .join(' ');
      cues = buildCuesFromText(text, audio.durationMs);
      preferredVendor = 'local-ffmpeg-subtitle';
    } else {
      // tiktok-* — call the whisper provider's transcribe() to get
      // word-level cues from the actual narration audio.
      preferredVendor = 'local-whisper-subtitle';
      styleTemplate = captionStyle; // pass through to renderSubtitles
      const audioAbsPath = await materializeAsset(audio, rt, payload.pipelineRunId);
      const whisper = rt.registry.get<SubtitleProvider>('subtitle', preferredVendor);
      const transcribeOut = await whisper.transcribe({
        audioPath: audioAbsPath,
        language: 'en',
        context: {
          tenantId: payload.tenantId,
          personaId: payload.personaId,
          pipelineRunId: payload.pipelineRunId,
        },
      });
      cues = transcribeOut.data.cues;
    }

    if (cues.length === 0) {
      rt.logger.warn(
        { pipelineRunId: payload.pipelineRunId, captionStyle, durationMs: audio.durationMs },
        'subtitle: no cues produced; skipping',
      );
      return;
    }

    const result = await rt.router.call<
      SubtitleProvider,
      { burnedInVideoPath: string; srtPath?: string; vttPath?: string; model: string }
    >(
      {
        capability: 'subtitle',
        vendor: preferredVendor,
        context: {
          tenantId: payload.tenantId,
          personaId: payload.personaId,
          pipelineRunId: payload.pipelineRunId,
        },
      },
      async (adapter) => {
        const out = await adapter.renderSubtitles({
          videoPath: compositeAbsPath,
          cues,
          ...(styleTemplate !== undefined && { styleTemplate }),
          context: {
            tenantId: payload.tenantId,
            personaId: payload.personaId,
            pipelineRunId: payload.pipelineRunId,
          },
        });
        if (out.data.burnedInVideoPath === undefined) {
          throw new Error('subtitle adapter returned no burnedInVideoPath');
        }
        return {
          data: {
            burnedInVideoPath: out.data.burnedInVideoPath,
            ...(out.data.srtPath !== undefined && { srtPath: out.data.srtPath }),
            ...(out.data.vttPath !== undefined && { vttPath: out.data.vttPath }),
            model: out.data.model,
          },
          telemetry: out.telemetry,
        };
      },
    );

    // Persist the burned mp4 to storage as a new VideoAsset.
    const storage = rt.registry.get<StorageProvider>(
      'storage',
      rt.registry.fallbackChain('storage')[0] ?? 'mock',
    );
    const burnedBytes = await readFile(result.data.burnedInVideoPath);
    const burnedSize = (await stat(result.data.burnedInVideoPath)).size;
    const key = storageKey({
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      stage: 'subtitle',
      filename: `${newPrefixedId('sub')}.mp4`,
    });
    await storage.put({ path: key, body: burnedBytes, contentType: 'video/mp4' });

    const subtitled: VideoAsset = {
      id: newPrefixedId('a'),
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      type: 'video',
      stage: 'subtitle',
      status: 'generated',
      storagePath: key,
      mimeType: 'video/mp4',
      sizeBytes: burnedSize,
      source: { vendor: 'subtitle', model: result.data.model },
      metadata: {
        sourceCompositeAssetId: composite.id,
        cueCount: cues.length,
        ...(result.data.srtPath !== undefined && { srtPath: result.data.srtPath }),
        ...(result.data.vttPath !== undefined && { vttPath: result.data.vttPath }),
      },
      durationMs: composite.durationMs,
      width: composite.width,
      height: composite.height,
      fps: composite.fps,
      hasSubtitles: true,
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.assets.create(subtitled);
    await rt.pipeline.audit(
      payload.tenantId,
      'system',
      'asset.generated',
      'Asset',
      subtitled.id,
      { stage: 'subtitle' },
    );
  });
}

async function materializeAsset(
  asset: Asset,
  rt: Runtime,
  pipelineRunId: PipelineRunId,
): Promise<string> {
  const storage = rt.registry.get<StorageProvider>(
    'storage',
    rt.registry.fallbackChain('storage')[0] ?? 'mock',
  );
  const obj = await storage.get(asset.storagePath);
  const tmpDir = join(tmpdir(), 'aivg-subtitle', pipelineRunId);
  await mkdir(tmpDir, { recursive: true });
  const absPath = join(tmpDir, `${asset.id}.mp4`);
  await writeFile(absPath, obj.body);
  return absPath;
}
