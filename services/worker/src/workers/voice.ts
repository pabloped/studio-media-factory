import { newPrefixedId, NotFoundError } from '@aivg/core';
import type {
  AudioAsset,
  PersonaId,
  PipelineRunId,
  ScriptId,
  TenantId,
} from '@aivg/domain';
import { storageKey } from '@aivg/orchestrator';
import type { StorageProvider, VoiceProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { materializeAssetBody } from './_asset-bytes.js';
import { postprocessVoiceWav } from './_audio-postprocess.js';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';
import { maybeEnqueueComposite } from './_pipeline-events.js';

interface VoiceJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  scriptId: ScriptId;
  pipelineRunId: PipelineRunId;
  language?: string;
}

export function registerVoiceWorker(runtime: Runtime): void {
  registerStageWorker<VoiceJob>(runtime, 'voice-generation', async (payload, rt) => {
    const script = await rt.persistence.scripts.findById(payload.scriptId);
    if (!script) throw new NotFoundError(`Script not found: ${payload.scriptId}`);
    const persona = await rt.persistence.personas.findById(payload.tenantId, payload.personaId);
    if (!persona) throw new NotFoundError(`Persona not found: ${payload.personaId}`);

    const text = [script.structure.hook, ...script.structure.beats, script.structure.cta]
      .filter((s): s is string => typeof s === 'string' && s.length > 0)
      .join('\n');

    // Resolve the persona's cloned voice id (the speaker name registered
    // with the provider via voice-profile-from-path). Without a profile,
    // we send `persona.id` as a fallback — providers that don't support
    // arbitrary voice ids will pick a default voice or fall back to mock.
    const voiceProfile = await rt.persistence.voiceProfiles.findByPersona(persona.id);
    const voiceId = voiceProfile?.vendorVoiceId ?? persona.id;
    // Precedence: explicit job payload > script's structure.language >
    // persona voice profile > 'en'. The script-level override exists
    // because cloned voices are language-agnostic (XTTS does zero-shot
    // multilingual from any sample) but the profile's language field
    // gets stamped from the cloning sample's language by default. A
    // mara cloned from Spanish samples can speak fluent English — we
    // just need to tell the synth which language to interpret tokens
    // (numbers/dates/abbreviations) in.
    const language =
      payload.language ??
      script.structure.language ??
      voiceProfile?.settings.language ??
      'en';

    const result = await rt.router.call<
      VoiceProvider,
      { storagePath: string; durationMs: number; sampleRate: number; model: string; format: string; vendor: string }
    >(
      {
        capability: 'voice',
        context: {
          tenantId: persona.tenantId,
          personaId: persona.id,
          pipelineRunId: payload.pipelineRunId,
        },
      },
      async (adapter) => {
        const out = await adapter.synthesize({
          text,
          voiceId,
          language,
          context: {
            tenantId: persona.tenantId,
            personaId: persona.id,
            pipelineRunId: payload.pipelineRunId,
          },
        });
        return {
          data: {
            storagePath: out.data.storagePath,
            durationMs: out.data.durationMs,
            sampleRate: out.data.sampleRate,
            model: out.data.model,
            // Carry the actual format the provider produced (wav/mp3/ogg)
            // through to the storage step so the file gets the right
            // extension + mime type.
            format: out.data.format,
            // The router records the vendor on telemetry; pass it through
            // so the asset's `source.vendor` reflects which provider
            // actually generated the audio (no more hardcoded 'voice').
            vendor: adapter.vendor,
          },
          telemetry: out.telemetry,
        };
      },
    );

    const fmt = (result.data.format || 'wav').toLowerCase();
    const mimeMap: Record<string, string> = {
      wav: 'audio/wav',
      mp3: 'audio/mpeg',
      ogg: 'audio/ogg',
    };
    const mimeType = mimeMap[fmt] ?? 'application/octet-stream';

    const key = storageKey({
      tenantId: persona.tenantId,
      personaId: persona.id,
      pipelineRunId: payload.pipelineRunId,
      stage: 'voice',
      filename: `${newPrefixedId('aud')}.${fmt}`,
    });
    const storage = rt.registry.get<StorageProvider>(
      'storage',
      rt.registry.fallbackChain('storage')[0] ?? 'mock',
    );
    let body = await materializeAssetBody(result.data.storagePath);

    // Optional broadcast mastering: -16 LUFS loudnorm + soft compressor
    // + presence EQ. Only runs on WAV (the loudnorm filter expects PCM
    // input). Falls back to raw bytes on any ffmpeg error — never block
    // the render on a polish step.
    if (rt.config.VOICE_POSTPROCESS_ENABLED && fmt === 'wav') {
      const before = body.length;
      body = await postprocessVoiceWav(body, {
        ...(rt.config.FFMPEG_PATH !== undefined && { binary: rt.config.FFMPEG_PATH }),
        logger: { warn: (...a) => rt.logger.warn(...(a as [object, string])) },
      });
      rt.logger.debug(
        { pipelineRunId: payload.pipelineRunId, beforeBytes: before, afterBytes: body.length },
        'voice: post-process applied (loudnorm + compressor + EQ)',
      );
    }

    await storage.put({ path: key, body, contentType: mimeType });

    const audio: AudioAsset = {
      id: newPrefixedId('a'),
      tenantId: persona.tenantId,
      personaId: persona.id,
      pipelineRunId: payload.pipelineRunId,
      type: 'audio',
      stage: 'voice',
      status: 'validated',
      storagePath: key,
      mimeType,
      source: {
        vendor: result.data.vendor,
        model: result.data.model,
        prompt: text.slice(0, 200),
      },
      metadata: { sourceUrl: result.data.storagePath, voiceId },
      durationMs: result.data.durationMs,
      sampleRate: result.data.sampleRate,
      transcript: text,
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.assets.create(audio);
    await rt.pipeline.audit(persona.tenantId, 'system', 'asset.generated', 'Asset', audio.id, {
      stage: 'voice',
      durationMs: audio.durationMs,
    });

    // Event-driven trigger: audio just landed; if all images are also
    // validated and no image/identity job is in flight, this is the
    // signal to fire composite. Helper handles idempotency (won't
    // double-enqueue if identity already triggered it).
    await maybeEnqueueComposite(rt, {
      tenantId: persona.tenantId,
      personaId: persona.id,
      pipelineRunId: payload.pipelineRunId,
      ...(payload.scriptId !== undefined && { scriptId: payload.scriptId }),
      ...(payload.renderJobId !== undefined && { selfJobId: payload.renderJobId }),
    });
  });
}
