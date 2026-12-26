import { newPrefixedId, NotFoundError, ValidationError } from '@aivg/core';
import type {
  ContentIdeaId,
  PersonaId,
  PipelineRunId,
  Script,
  Shot,
  TenantId,
} from '@aivg/domain';
import type { LLMProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { z } from 'zod';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';
import { MAX_BEATS_LONG, MAX_BEATS_SHORT, narrationBudget } from './_narration-timing.js';

interface ScriptJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  ideaId: ContentIdeaId;
  pipelineRunId: PipelineRunId;
  durationTargetSec: number;
  variants?: number;
  /** When `long_form`, the worker uses the multi-shot prompt template
   *  and persists `Script.structure.shots`. Default `short_form`. */
  format?: 'short_form' | 'long_form';
  /** Hint to the LLM for `long_form` only. Default 8 shots. */
  shotCount?: number;
  /** `false` when the persona only narrates and does not appear in the
   *  images. Saved on the script, where the image worker reads it. */
  useIdentity?: boolean;
}

/** What the script prompt is told about the images, for each of the two cases. */
const SCENE_WITH_PRESENTER =
  'The presenter appears in every image, so each imagePrompt describes a person in a place: where they are, what is around them and the light, as a medium shot. Do not describe their face, which comes from reference photos.';
const SCENE_WITHOUT_PEOPLE =
  'No person appears in the images, because the presenter only narrates. Each imagePrompt describes a place, an object or a detail, with no people in it.';

// Loose shape for short-form — every field optional. Salvage in parse.
const shortFormSchema = z
  .object({
    hook: z.string().optional(),
    beats: z.array(z.unknown()).optional(),
    cta: z.string().optional(),
    imagePrompt: z.unknown().optional(),
  })
  .passthrough();

// Loose shape for long-form. Same as short-form plus shots/musicMood,
// also all optional so a 3B LLM mis-firing on one field doesn't kill
// the whole render. Parse function fills in defaults.
const longFormSchema = z
  .object({
    hook: z.string().optional(),
    beats: z.array(z.unknown()).optional(),
    cta: z.string().optional(),
    shots: z.array(z.unknown()).optional(),
    musicMood: z.string().optional(),
  })
  .passthrough();

// Strip patterns LLMs love to prepend even when told not to:
//   "Hook: ..."  "Beat 1: ..."  "1. ..."  "1) ..."  "- ..."
const LABEL_PREFIX = /^\s*(?:hook|beat\s*\d*|cta|intro|outro|shot\s*\d*)\s*[:\-–—]\s*/i;
const ENUM_PREFIX = /^\s*(?:\d+[.)]|[-*•])\s+/;

function clean(line: string): string {
  let out = line.trim();
  // Strip label/enumeration up to twice (covers "Beat 1: 1. text").
  for (let i = 0; i < 2; i++) {
    const before = out;
    out = out.replace(LABEL_PREFIX, '').replace(ENUM_PREFIX, '').trim();
    if (out === before) break;
  }
  return out;
}

interface ShortFormResult {
  hook: string;
  beats: string[];
  cta: string;
  /** The scene of the one image of a short video, when the model wrote one. */
  imagePrompt?: string;
}
interface LongFormResult extends ShortFormResult {
  shots: Shot[];
  musicMood?: string;
}

export function registerScriptWorker(runtime: Runtime): void {
  registerStageWorker<ScriptJob>(runtime, 'script-generation', async (payload, rt) => {
    const idea = await rt.persistence.contentIdeas.findById(payload.ideaId);
    if (!idea) throw new NotFoundError(`Idea not found: ${payload.ideaId}`);
    const persona = await rt.persistence.personas.findById(payload.tenantId, payload.personaId);
    if (!persona) throw new NotFoundError(`Persona not found: ${payload.personaId}`);

    // Language for the spoken text. Pulled from the persona's voice profile
    // so the LLM writes in the same language XTTS will read in. Without a
    // profile we default to English.
    const voiceProfile = await rt.persistence.voiceProfiles.findByPersona(persona.id);
    const language = voiceProfile?.settings.language ?? 'en';

    const format = payload.format ?? 'short_form';
    const shotCount = payload.shotCount ?? defaultShotCount(payload.durationTargetSec);

    const rendered = await rt.prompts.render(
      format === 'long_form' ? 'scripts.generate-long-form' : 'scripts.generate',
      {
        idea: { title: idea.title, summary: idea.summary },
        durationTargetSec: payload.durationTargetSec,
        tone: 'casual',
        language,
        sceneGuide: payload.useIdentity === false ? SCENE_WITHOUT_PEOPLE : SCENE_WITH_PRESENTER,
        // The prompt is told how much text fits in the length that was asked
        // for, as a number of beats and of words.
        ...narrationBudget(
          payload.durationTargetSec,
          format === 'long_form' ? MAX_BEATS_LONG : MAX_BEATS_SHORT,
        ),
        ...(format === 'long_form' && { shotCount }),
      },
      { tenantId: persona.tenantId },
    );

    const variants = Math.max(1, payload.variants ?? 1);
    for (let i = 0; i < variants; i++) {
      const result = await rt.router.call<
        LLMProvider,
        ShortFormResult | LongFormResult
      >(
        {
          capability: 'llm',
          context: {
            tenantId: persona.tenantId,
            personaId: persona.id,
            pipelineRunId: payload.pipelineRunId,
            prompt: {
              templateId: rendered.templateId,
              version: rendered.templateVersion,
              hash: rendered.hash,
            },
          },
        },
        async (adapter) => {
          const out = await adapter.generateStructured({
            schemaName: format === 'long_form' ? 'LongFormScript' : 'ScriptStructure',
            schema: format === 'long_form' ? longFormSchema : shortFormSchema,
            prompt: rendered.rendered,
            ...(rendered.systemPrompt !== undefined && { systemPrompt: rendered.systemPrompt }),
            // Slightly different temperature per variant so multi-variant
            // generations don't return identical scripts.
            temperature: 0.6 + i * 0.15,
            // Long-form needs more output budget — the JSON includes
            // shots[] with imagePrompts. Default Ollama num_predict is
            // ~512 tokens which truncates a 10-shot script.
            ...(format === 'long_form' && { maxTokens: 4096 }),
            parse: format === 'long_form'
              ? (raw) => parseLongForm(raw, language, shotCount, payload.durationTargetSec)
              : (raw) => parseShortForm(raw, language),
            context: {
              tenantId: persona.tenantId,
              personaId: persona.id,
              pipelineRunId: payload.pipelineRunId,
            },
          });
          return { data: out.data.data, telemetry: out.telemetry };
        },
      );

      const isLong = format === 'long_form';
      const longResult = isLong ? (result.data as LongFormResult) : null;
      const shortShots = isLong
        ? undefined
        : shotsOfShortScript(result.data as ShortFormResult, {
            idea,
            durationTargetSec: payload.durationTargetSec,
            ...(payload.useIdentity !== undefined && { useIdentity: payload.useIdentity }),
          });
      const script: Script = {
        id: newPrefixedId('s'),
        ideaId: idea.id,
        personaId: persona.id,
        version: i + 1,
        structure: {
          hook: result.data.hook,
          beats: result.data.beats,
          cta: result.data.cta,
          ...(longResult && { shots: longResult.shots }),
          ...(shortShots && { shots: shortShots }),
          ...(payload.useIdentity !== undefined && { useIdentity: payload.useIdentity }),
          ...(longResult?.musicMood !== undefined && { musicMood: longResult.musicMood }),
        },
        durationTargetSec: payload.durationTargetSec,
        status: 'draft',
        createdAt: new Date().toISOString(),
      };
      await rt.persistence.scripts.create(script);
      await rt.pipeline.audit(persona.tenantId, 'system', 'script.created', 'Script', script.id, {
        ideaId: idea.id,
        format,
        ...(longResult && { shotCount: longResult.shots.length }),
      });
    }

    // Mark idea as used so the optimizer can dedupe.
    await rt.persistence.contentIdeas.update({ ...idea, status: 'used' });
  });
}

/**
 * Reasonable default shot count when the caller didn't specify. Aim for
 * ~12-15 seconds per shot — long enough to read, short enough to keep
 * visual energy. So a 30 s short = 3 shots, 180 s long-form = 12-15.
 */
function defaultShotCount(durationSec: number): number {
  return Math.max(3, Math.min(20, Math.round(durationSec / 14)));
}

/**
 * The one scene of a short video, as the list of shots the image worker
 * reads. The scene comes from the model. When the model wrote none, the
 * script has no shots and the image is the portrait of the persona, as
 * before; unless the persona does not appear, where a portrait would show
 * a stranger, so the idea stands in for the scene.
 */
export function shotsOfShortScript(
  result: { imagePrompt?: string },
  options: {
    idea: { title: string; summary: string };
    durationTargetSec: number;
    useIdentity?: boolean;
  },
): Shot[] | undefined {
  const scene =
    result.imagePrompt ??
    (options.useIdentity === false
      ? `${options.idea.title}, ${options.idea.summary}`
      : undefined);
  if (scene === undefined) return undefined;
  return [
    {
      order: 0,
      imagePrompt: scene,
      // A shot lasts 60 seconds at most. The length of a video with one
      // image is the length of its narration, whatever this says.
      durationSec: Math.max(1, Math.min(60, options.durationTargetSec)),
    },
  ];
}

export function parseShortForm(raw: string, language: string): ShortFormResult {
  const obj = extractJsonObject(raw);
  const parsed = shortFormSchema.parse(obj);

  const beats = (parsed.beats ?? [])
    .filter((b): b is string => typeof b === 'string' && b.length > 0)
    .map(clean)
    .filter((b) => b.length > 0)
    .slice(0, MAX_BEATS_SHORT);

  if (beats.length === 0) {
    throw new ValidationError(
      `LLM returned no usable beats: ${JSON.stringify(obj).slice(0, 200)}`,
    );
  }

  const hook =
    parsed.hook && parsed.hook.trim().length > 0
      ? clean(parsed.hook)
      : (beats[0] as string);

  const cta =
    parsed.cta && parsed.cta.trim().length > 0
      ? clean(parsed.cta)
      : language.startsWith('es')
        ? 'Seguime para más.'
        : 'Follow for more.';

  // The scene is optional: a small model sometimes leaves it out, or uses
  // another name for it.
  const loose = parsed as Record<string, unknown>;
  const scene = [loose['imagePrompt'], loose['image_prompt'], loose['scene']].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );

  return { hook, beats, cta, ...(scene !== undefined && { imagePrompt: scene.trim() }) };
}

function parseLongForm(
  raw: string,
  language: string,
  expectedShotCount: number,
  totalDurationSec: number,
): LongFormResult {
  const obj = extractJsonObject(raw);
  const parsed = longFormSchema.parse(obj);

  // Reuse short-form salvage for hook/beats/cta. Allow more beats for
  // long-form — narrator reads them all, so up to 25 sentences is fine.
  const beats = (parsed.beats ?? [])
    .filter((b): b is string => typeof b === 'string' && b.length > 0)
    .map(clean)
    .filter((b) => b.length > 0)
    .slice(0, MAX_BEATS_LONG);

  if (beats.length === 0) {
    throw new ValidationError(
      `LLM returned no usable beats for long-form: ${JSON.stringify(obj).slice(0, 200)}`,
    );
  }

  const hook =
    parsed.hook && parsed.hook.trim().length > 0
      ? clean(parsed.hook)
      : (beats[0] as string);

  const cta =
    parsed.cta && parsed.cta.trim().length > 0
      ? clean(parsed.cta)
      : language.startsWith('es')
        ? 'Seguime para más.'
        : 'Follow for more.';

  const shots = normalizeShots(parsed.shots, expectedShotCount, totalDurationSec);

  if (shots.length === 0) {
    throw new ValidationError(
      `LLM returned no usable shots for long-form: ${JSON.stringify(obj).slice(0, 200)}`,
    );
  }

  const result: LongFormResult = { hook, beats, cta, shots };
  if (parsed.musicMood && parsed.musicMood.trim().length > 0) {
    result.musicMood = parsed.musicMood.trim();
  }
  return result;
}

/**
 * Normalize whatever the LLM returned for `shots` into well-formed
 * Shot[]. Drops malformed entries, clamps durations, ensures contiguous
 * `order`, fills in missing fields with sensible defaults. If the
 * LLM returned the wrong shape entirely (string array, etc.), we
 * give up and the caller throws.
 */
function normalizeShots(
  raw: unknown,
  expectedCount: number,
  totalDurationSec: number,
): Shot[] {
  if (!Array.isArray(raw)) return [];
  const candidates: Shot[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    if (typeof r !== 'object' || r === null) continue;
    const obj = r as Record<string, unknown>;
    const imagePrompt =
      typeof obj['imagePrompt'] === 'string' ? (obj['imagePrompt'] as string).trim()
      : typeof obj['prompt'] === 'string' ? (obj['prompt'] as string).trim()
      : '';
    if (imagePrompt.length === 0) continue;

    const durationRaw =
      typeof obj['durationSec'] === 'number' ? (obj['durationSec'] as number)
      : typeof obj['duration'] === 'number' ? (obj['duration'] as number)
      : NaN;
    const duration = Number.isFinite(durationRaw) && durationRaw > 0
      ? Math.max(1, Math.min(60, durationRaw))
      : Math.max(1, Math.round(totalDurationSec / Math.max(1, expectedCount)));

    const transition: Shot['transitionIn'] =
      obj['transitionIn'] === 'fade' ? 'fade' : 'cut';

    const shot: Shot = {
      order: candidates.length,
      imagePrompt,
      durationSec: duration,
      transitionIn: transition,
    };
    if (typeof obj['dialogText'] === 'string' && (obj['dialogText'] as string).trim().length > 0) {
      shot.dialogText = (obj['dialogText'] as string).trim();
    }
    candidates.push(shot);
  }
  return candidates;
}

/**
 * Pull the first JSON object out of an LLM response. Tolerates prose
 * preambles ("Sure, here is your script:") and trailing markdown.
 */
function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const jsonStart = trimmed.indexOf('{');
  const jsonEnd = trimmed.lastIndexOf('}');
  if (jsonStart === -1 || jsonEnd === -1) {
    throw new ValidationError(`LLM did not return JSON: ${trimmed.slice(0, 120)}`);
  }
  return JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
}
