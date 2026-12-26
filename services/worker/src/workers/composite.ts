import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { newPrefixedId, TransientError } from '@aivg/core';
import type {
  Asset,
  AudioAsset,
  ImageAsset,
  PersonaId,
  PipelineRunId,
  ScriptId,
  TenantId,
  VideoAsset,
} from '@aivg/domain';
import { narrationPartIndex } from '@aivg/domain';
import { storageKey } from '@aivg/orchestrator';
import type {
  EditingProvider,
  MusicProvider,
  StorageProvider,
  Timeline,
} from '@aivg/providers';
import { FADE_TRANSITION_MS } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { materializeAssetBody } from './_asset-bytes.js';
import { fitScenesToNarration, scenesAtNarration } from './_narration-timing.js';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

/**
 * Materialize an asset's bytes to a temporary file on disk and return the
 * absolute path. ffmpeg consumes inputs as filesystem paths, but
 * `Asset.storagePath` is the storage-key (relative for local-fs, opaque
 * for S3-style). Materializing decouples the composite worker from the
 * specific storage backend.
 */
async function materializeToFile(
  asset: Asset,
  rt: Runtime,
  pipelineRunId: PipelineRunId,
): Promise<string> {
  const storage = rt.registry.get<StorageProvider>(
    'storage',
    rt.registry.fallbackChain('storage')[0] ?? 'mock',
  );
  const obj = await storage.get(asset.storagePath);
  // Pick a sensible filename suffix from the mime type so ffmpeg can
  // sniff the format correctly (it usually relies on the file extension).
  const ext =
    asset.mimeType.includes('mp4') ? 'mp4' :
    asset.mimeType.includes('png') ? 'png' :
    asset.mimeType.includes('jpeg') ? 'jpg' :
    asset.mimeType.includes('webp') ? 'webp' :
    asset.mimeType.includes('wav') ? 'wav' :
    asset.mimeType.includes('mpeg') ? 'mp3' :
    asset.mimeType.includes('ogg') ? 'ogg' :
    'bin';
  const tmpDir = join(tmpdir(), 'aivg-composite', pipelineRunId);
  await mkdir(tmpDir, { recursive: true });
  const absPath = join(tmpDir, `${asset.id}.${ext}`);
  await writeFile(absPath, obj.body);
  return absPath;
}

interface CompositeJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  pipelineRunId: PipelineRunId;
  /** Optional script id — propagated to subtitle worker so it can pull
   *  the script text without re-querying. */
  scriptId?: string;
}

export function registerCompositeWorker(runtime: Runtime): void {
  registerStageWorker<CompositeJob>(runtime, 'composite-render', async (payload, rt) => {
    const assets = await rt.persistence.assets.listByPipelineRun(payload.pipelineRunId);

    // Idempotency: if a composite VideoAsset already exists for this
    // pipelineRunId, this job is a duplicate enqueue (race between
    // identity and voice both firing maybeEnqueueComposite). Skip
    // generation and let the duplicate succeed quietly.
    const existingComposite = assets.find(
      (a): a is VideoAsset => a.type === 'video' && a.stage === 'composite',
    );
    if (existingComposite) {
      rt.logger.info(
        { pipelineRunId: payload.pipelineRunId, assetId: existingComposite.id },
        'composite: already exists for this run, skipping (duplicate enqueue)',
      );
      return;
    }

    const audio = assets.find((a): a is AudioAsset => a.type === 'audio');
    const video = assets.find((a): a is VideoAsset => a.type === 'video' && a.stage === 'lipsync');

    // All validated images for this run. Multi-shot path needs ALL of
    // them (sorted by shotIndex); single-shot path uses just the first.
    const images = assets
      .filter((a): a is ImageAsset => a.type === 'image' && a.status === 'validated')
      .sort((a, b) => {
        const ai = (a.metadata?.['shotIndex'] as number | undefined) ?? 0;
        const bi = (b.metadata?.['shotIndex'] as number | undefined) ?? 0;
        return ai - bi;
      });

    // Multi-shot detection: more than one validated image AND each
    // has a shotIndex in metadata (set by the image worker). Lipsync
    // takes precedence even in long-form (one talking-head clip > N
    // stills) — but realistically lipsync over multi-shot needs a
    // different stitch (lipsync per shot). For now: if lipsync video
    // exists, use it as the sole base; otherwise multi-shot if N>1
    // images, otherwise single image.
    const isMultiShot =
      !video &&
      images.length > 1 &&
      images.every((img) => typeof img.metadata?.['shotIndex'] === 'number');

    // Lipsync is best-effort and runs in parallel. We do NOT wait for
    // it: if it finished by the time composite gets the GPU, great —
    // we use the talking-head VideoAsset. If lipsync is still running
    // or failed (no face detected, audio mismatch, etc.), composite
    // proceeds with the static image. Lipsync that finishes after
    // composite produces an orphan VideoAsset — a future "re-render"
    // worker can detect this and rebuild composite if desired.
    const base: Asset | undefined = video ?? images[0];

    if (!base) {
      // Throw Transient (not silent return) when upstream image isn't ready
      // yet — the job bus retries with backoff and we'll find it on a
      // subsequent attempt.
      throw new TransientError(
        `composite: no image/video asset yet for run ${payload.pipelineRunId} (audio=${audio ? 'ready' : 'pending'}); will retry`,
      );
    }
    if (!audio) {
      throw new TransientError(
        `composite: no audio asset yet for run ${payload.pipelineRunId}; will retry`,
      );
    }

    // Materialize bytes to disk for ffmpeg consumption.
    const audioAbsPath = await materializeToFile(audio, rt, payload.pipelineRunId);

    // Output dimensions follow the aspect stamped on the image assets
    // (image worker stamps `metadata.aspect` from the script). Default
    // to 9:16 vertical when missing for backward compat.
    const aspect =
      (images[0]?.metadata?.['aspect'] as string | undefined) ??
      (base.metadata?.['aspect'] as string | undefined) ??
      '9:16';
    const { width, height } = aspectToDims(aspect);

    let timeline: Timeline;
    if (isMultiShot) {
      // Build N image clips with their motion and transition. Both come
      // from the script's Shot definition; the image worker stamped them
      // into asset metadata so the composite doesn't need to re-query the
      // script. The durations come from the script too, and are then
      // fitted to the narration that was really recorded, so that the
      // voice is never cut and every scene is shown.
      const scenes = images.map((img) => ({
        durationMs: Math.round(
          ((img.metadata?.['shotDurationSec'] as number | undefined) ?? 8) * 1000,
        ),
        fadeIn: img.metadata?.['shotTransitionIn'] === 'fade',
      }));
      // A script whose shots say where in the narration they start is timed
      // from the narration itself: each scene comes in with its sentence,
      // whatever pace the voice read at.
      const anchored = await scenesOfAnchoredScript(rt, payload.scriptId, images, audio.durationMs);
      if (anchored) {
        rt.logger.info(
          { pipelineRunId: payload.pipelineRunId, narrationMs: audio.durationMs, scenesMs: anchored },
          'composite: scenes placed where their part of the narration starts',
        );
      }
      const fitted = anchored
        ? { durationsMs: anchored, change: 'kept' as const }
        : fitScenesToNarration(scenes, audio.durationMs, FADE_TRANSITION_MS);
      if (fitted.change !== 'kept') {
        rt.logger.info(
          {
            pipelineRunId: payload.pipelineRunId,
            narrationMs: audio.durationMs,
            scenesMs: scenes.reduce((sum, s) => sum + s.durationMs, 0),
            fittedMs: fitted.durationsMs.reduce((sum, d) => sum + d, 0),
            change: fitted.change,
          },
          'composite: scene durations fitted to the narration',
        );
      }

      const clips: Timeline['clips'] = [];
      let cursor = 0;
      for (const [i, img] of images.entries()) {
        const durMs = fitted.durationsMs[i] as number;
        const absPath = await materializeToFile(img, rt, payload.pipelineRunId);
        const motion = img.metadata?.['shotMotion'] as
          | Timeline['clips'][number]['motion']
          | undefined;
        const transitionIn = img.metadata?.['shotTransitionIn'] as
          | Timeline['clips'][number]['transitionIn']
          | undefined;
        clips.push({
          sourcePath: absPath,
          startMs: cursor,
          endMs: cursor + durMs,
          type: 'image',
          ...(motion !== undefined && { motion }),
          ...(transitionIn !== undefined && { transitionIn }),
        });
        cursor += durMs;
      }
      timeline = {
        width,
        height,
        fps: 30,
        clips,
        overlays: [],
        audioTracks: [{ sourcePath: audioAbsPath, volume: 1 }],
      };
    } else {
      // Single-shot legacy: one base clip + audio. The duration
      // matters less here because `-shortest` clips video to audio.
      const baseAbsPath = await materializeToFile(base, rt, payload.pipelineRunId);
      timeline = {
        width,
        height,
        fps: 30,
        clips: [
          {
            sourcePath: baseAbsPath,
            startMs: 0,
            endMs: video?.durationMs ?? 8_000,
            type: video ? 'video' : 'image',
          },
        ],
        overlays: [],
        audioTracks: [{ sourcePath: audioAbsPath, volume: 1 }],
      };
    }

    // Background music: when the script has a musicMood, ask the music
    // provider to pick a track and add it as a second audio track.
    // The ffmpeg adapter mixes it in via amix at the configured volume.
    // Only runs if the routed music provider is real (not mock — the
    // mock returns a non-existent path that ffmpeg can't read).
    const script = payload.scriptId
      ? await rt.persistence.scripts.findById(payload.scriptId)
      : null;
    const musicMood = script?.structure.musicMood;
    if (musicMood && script) {
      const musicVendor = rt.registry.fallbackChain('music')[0];
      if (musicVendor && musicVendor !== 'mock') {
        try {
          const musicResult = await rt.router.call<
            MusicProvider,
            { trackPath: string; trackTitle: string; trackLicense: string; durationSec: number }
          >(
            {
              capability: 'music',
              context: {
                tenantId: payload.tenantId,
                personaId: payload.personaId,
                pipelineRunId: payload.pipelineRunId,
              },
            },
            async (adapter) =>
              adapter.pickTrack({
                mood: musicMood,
                desiredDurationSec: Math.max(1, Math.round(audio.durationMs / 1000)),
                context: {
                  tenantId: payload.tenantId,
                  personaId: payload.personaId,
                  pipelineRunId: payload.pipelineRunId,
                },
              }),
          );
          const musicVolume = script.structure.musicVolume ?? 0.15;
          timeline.audioTracks.push({
            sourcePath: musicResult.data.trackPath,
            volume: Math.max(0, Math.min(1, musicVolume)),
          });
          rt.logger.info(
            {
              pipelineRunId: payload.pipelineRunId,
              track: musicResult.data.trackTitle,
              license: musicResult.data.trackLicense,
              volume: musicVolume,
            },
            'composite: background music added',
          );
        } catch (error: unknown) {
          rt.logger.warn(
            {
              pipelineRunId: payload.pipelineRunId,
              mood: musicMood,
              err: error instanceof Error ? error.message : 'unknown',
            },
            'composite: music provider failed; proceeding without background track',
          );
        }
      }
    }

    const result = await rt.router.call<EditingProvider, { storagePath: string; durationMs: number; format: string; model: string }>(
      {
        capability: 'editing',
        context: { tenantId: payload.tenantId, personaId: payload.personaId, pipelineRunId: payload.pipelineRunId },
      },
      async (adapter) =>
        adapter.composite({
          timeline,
          context: { tenantId: payload.tenantId, personaId: payload.personaId, pipelineRunId: payload.pipelineRunId },
        }),
    );

    const key = storageKey({
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      stage: 'composite',
      filename: `${newPrefixedId('cmp')}.mp4`,
    });
    const storage = rt.registry.get<StorageProvider>('storage', rt.registry.fallbackChain('storage')[0] ?? 'mock');
    const body = await materializeAssetBody(result.data.storagePath);
    await storage.put({ path: key, body, contentType: 'video/mp4' });

    const composite: VideoAsset = {
      id: newPrefixedId('a'),
      tenantId: payload.tenantId,
      personaId: payload.personaId,
      pipelineRunId: payload.pipelineRunId,
      type: 'video',
      stage: 'composite',
      status: 'generated',
      storagePath: key,
      mimeType: 'video/mp4',
      source: { vendor: 'editing', model: result.data.model },
      metadata: { timeline, sourceUrl: result.data.storagePath },
      durationMs: result.data.durationMs,
      width: timeline.width,
      height: timeline.height,
      fps: timeline.fps,
      hasSubtitles: false,
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.assets.create(composite);
    await rt.pipeline.audit(payload.tenantId, 'system', 'asset.generated', 'Asset', composite.id, {
      stage: 'composite',
    });
    await rt.pipeline.createReviewTask({
      assetId: composite.id,
      stage: 'composite',
      note: 'Composite ready for human approval before publishing.',
    });

    // Event-driven trigger: subtitle stage runs only after composite
    // is on disk. Skip entirely when the script asks for `captionStyle:
    // 'none'` — the composite mp4 is the deliverable.
    if (payload.scriptId) {
      const captionStyle = script?.structure.captionStyle ?? 'classic';
      if (captionStyle === 'none') {
        rt.logger.info(
          { pipelineRunId: payload.pipelineRunId },
          'composite: captionStyle="none", skipping subtitle stage',
        );
      } else {
        await rt.pipeline.enqueueStage({
          stage: 'subtitle',
          pipelineRunId: payload.pipelineRunId,
          tenantId: payload.tenantId,
          personaId: payload.personaId,
          payload: {
            tenantId: payload.tenantId,
            personaId: payload.personaId,
            pipelineRunId: payload.pipelineRunId,
            scriptId: payload.scriptId,
          },
        });
      }
    } else {
      rt.logger.warn(
        { pipelineRunId: payload.pipelineRunId },
        'composite: no scriptId in payload, skipping subtitle stage',
      );
    }
  });
}

/**
 * Map an aspect string to ffmpeg-friendly width/height. We standardize
 * on the typical short-form / long-form / square sizes; SDXL natively
 * does ~1024x1024 base and the image worker scales to these dimensions
 * via the model's bucket.
 */
function aspectToDims(aspect: string): { width: number; height: number } {
  switch (aspect) {
    case '16:9':
      return { width: 1920, height: 1080 };
    case '1:1':
      return { width: 1080, height: 1080 };
    case '9:16':
    default:
      return { width: 1080, height: 1920 };
  }
}

/**
 * The lengths of the scenes of a script whose shots all say where in the
 * narration they start, or nothing when the script has no such shots, or
 * they do not match the images, or they cannot be placed.
 */
async function scenesOfAnchoredScript(
  rt: Runtime,
  scriptId: string | undefined,
  images: ImageAsset[],
  narrationMs: number | undefined,
): Promise<number[] | undefined> {
  if (!scriptId) return undefined;
  const script = await rt.persistence.scripts.findById(scriptId as ScriptId);
  const shots = script?.structure.shots;
  if (!script || !shots || shots.length !== images.length) return undefined;

  const anchors: number[] = [];
  const fades: boolean[] = [];
  for (const image of images) {
    const shot = shots.find((s) => s.order === image.metadata?.['shotIndex']);
    if (!shot || shot.startsAt === undefined) return undefined;
    const index = narrationPartIndex(shot.startsAt, script.structure.beats.length);
    if (index === undefined) return undefined;
    anchors.push(index);
    fades.push(shot.transitionIn === 'fade');
  }
  const parts = [script.structure.hook, ...script.structure.beats, script.structure.cta];
  return scenesAtNarration(parts, anchors, fades, narrationMs, FADE_TRANSITION_MS);
}
