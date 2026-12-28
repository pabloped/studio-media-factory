import { newPrefixedId, NotFoundError } from '@aivg/core';
import type {
  Asset,
  AspectRatio,
  ImageAsset,
  PersonaId,
  PipelineRunId,
  ScriptId,
  Shot,
  TenantId,
} from '@aivg/domain';
import { storageKey } from '@aivg/orchestrator';
import type { IdentityRef, ImageProvider, LLMProvider, StorageProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { materializeAssetBody } from './_asset-bytes.js';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';
import { maybeEnqueueComposite } from './_pipeline-events.js';
import { logImagePrompt } from './_prompt-log.js';

interface ImageJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  scriptId?: ScriptId;
  pipelineRunId: PipelineRunId;
  prompt: string;
  /**
   * Optional negative prompt forwarded to the adapter (ComfyUI uses it
   * for the SDXL CLIPTextEncode-negative input). When omitted, the
   * adapter's defaultNegativePrompt is used. Useful to forbid
   * back-of-head, side profiles, occluded faces — all of which SDXL
   * picks at random when the positive prompt doesn't pin a pose.
   */
  negativePrompt?: string;
  aspect?: AspectRatio;
  count?: number;
  /** Optional fixed seed for reproducible generation. */
  seed?: number;
}

// Pose framing reused across single-shot and multi-shot paths. SDXL
// given just a scene prompt with no pose hint hallucinates random
// framings (back-of-head, side profile, full-body). The prelude pins
// portrait composition and front-facing; the negative forbids the
// failure modes. InstantID still drives identity from the persona's
// reference photos — this only constrains the pose envelope.
const FRAMING_PRELUDE =
  'photorealistic vertical portrait, head and shoulders visible, ' +
  'front-facing, looking directly at camera, eye contact, ' +
  'face centered, soft natural lighting, sharp focus on face, ' +
  'shallow depth of field';
const FRAMING_NEGATIVE =
  'back of head, from behind, rear view, side profile, looking away, ' +
  'eyes closed, occluded face, hair covering face, hand covering face, ' +
  'sunglasses, hat covering face, low angle, far away shot, ' +
  'full body shot, multiple people, two people, group, crowd';

// Quality suffix appended to B-roll prompts (useIdentity:false) when
// the operator did NOT use elaborateImagePrompts. SDXL without
// quality tags tends toward soft/generic output; these keywords push
// it toward sharp, detailed, professional results. When
// elaborateImagePrompts is on, the LLM already inserts equivalent
// tags per its system prompt — we skip this suffix to avoid doubling.
const BROLL_QUALITY_SUFFIX =
  'hyper-detailed, 4k, sharp focus, professional photography, ' +
  'cinematic composition, dramatic lighting';
const BROLL_QUALITY_NEGATIVE =
  'blurry, low quality, oversaturated, amateur, jpeg artifacts, ' +
  'watermark, signature, text artifacts, deformed, ugly, lowres';

export function registerImageWorker(runtime: Runtime): void {
  registerStageWorker<ImageJob>(runtime, 'image-generation', async (payload, rt) => {
    const persona = await rt.persistence.personas.findById(payload.tenantId, payload.personaId);
    if (!persona) throw new NotFoundError(`Persona not found: ${payload.personaId}`);

    // Pull aspect + useIdentity + elaborate flag from the script if
    // there is one — these are content-level decisions, not per-render.
    // Falls back to payload or defaults for legacy short-form paths.
    const scriptForMeta = payload.scriptId
      ? await rt.persistence.scripts.findById(payload.scriptId)
      : null;
    const aspect: AspectRatio =
      scriptForMeta?.structure.aspect ?? payload.aspect ?? '9:16';
    const useIdentity = scriptForMeta?.structure.useIdentity ?? true;
    const elaboratePrompts = scriptForMeta?.structure.elaborateImagePrompts ?? false;
    const refine = scriptForMeta?.structure.refineImages ?? false;
    const stylePreference = scriptForMeta?.structure.stylePreference ?? '';

    // Pre-compute the full narration text once. Used to slice a per-shot
    // window so the LLM elaborator knows what's being said when each
    // image is on screen, and can produce visuals that match.
    const fullNarration = scriptForMeta
      ? [
          scriptForMeta.structure.hook,
          ...scriptForMeta.structure.beats,
          scriptForMeta.structure.cta,
        ]
          .filter((s): s is string => typeof s === 'string' && s.length > 0)
          .join(' ')
      : '';

    // Only fetch reference photos when identity is enabled. For tech
    // B-roll (code screenshots, infographics, hardware shots), skipping
    // InstantID gives SDXL freedom to render the scene without
    // forcing the persona's face into every frame.
    const identity = useIdentity ? await resolveIdentityRef(rt, persona.id) : undefined;

    // The face check compares an image with the persona's face. A script
    // made without the face has nothing to compare, so its images skip the
    // check, and this stage is the one that asks for the editing.
    const checkFace = useIdentity;
    const afterImages = async (): Promise<void> => {
      if (checkFace) return;
      await maybeEnqueueComposite(rt, {
        tenantId: payload.tenantId,
        personaId: payload.personaId,
        pipelineRunId: payload.pipelineRunId,
        ...(payload.scriptId !== undefined && { scriptId: payload.scriptId }),
        ...(payload.renderJobId !== undefined && { selfJobId: payload.renderJobId }),
      });
    };

    // Detect long-form: script has a non-empty `shots` array. When so,
    // we generate one image per shot, tagging each with shotIndex +
    // durationSec so the composite worker can build a timeline.
    const shots = await resolveShots(rt, payload.scriptId);

    if (shots.length > 0) {
      // MULTI-SHOT path. Each shot's imagePrompt becomes its own
      // generation. When `useIdentity=true` (default), we prepend the
      // portrait framing and pass the identity ref so InstantID locks
      // the persona's face. When `useIdentity=false` (tech B-roll,
      // infographics, code shots), we pass the imagePrompt verbatim
      // and skip framing/identity entirely — SDXL renders whatever
      // the operator wrote.
      // Total duration for proportional narration windowing.
      const totalDur = shots.reduce((s, sh) => s + sh.durationSec, 0);
      let narrationCursor = 0;

      for (const shot of shots) {
        // Compute this shot's window of the narration so the LLM
        // elaborator knows what's being said when this image is on
        // screen. Proportional split of the full narration across
        // shots — rough but good enough for tone/topic alignment.
        const startFrac = totalDur > 0 ? narrationCursor / totalDur : 0;
        const endFrac = totalDur > 0 ? (narrationCursor + shot.durationSec) / totalDur : 1;
        const narrationContext = fullNarration
          ? sliceProportional(fullNarration, startFrac, endFrac)
          : '';
        narrationCursor += shot.durationSec;

        // Optional LLM expansion: turn the operator's short prompt
        // ("code editor showing Rust") into a rich SDXL prompt with
        // lighting, framing, mood, style. Original is preserved on
        // the asset's metadata.originalPrompt for review.
        const elaborated = elaboratePrompts
          ? await elaborateImagePrompt(rt, {
              scene: shot.imagePrompt,
              aspect,
              stylePreference,
              narrationContext,
              shotIndex: shot.order,
              shotCount: shots.length,
              tenantId: persona.tenantId,
              personaId: persona.id,
              pipelineRunId: payload.pipelineRunId,
            })
          : shot.imagePrompt;

        // Compose the final prompt + negative based on use case:
        //  - useIdentity:true  → portrait framing prelude + portrait negative
        //  - useIdentity:false + elaborated → trust the LLM's quality tags
        //  - useIdentity:false + raw       → append generic B-roll quality suffix
        //                                      (SDXL needs explicit quality keywords or output is soft)
        let prompt: string;
        let negativePrompt: string | undefined;
        if (useIdentity) {
          prompt = `${elaborated}, ${FRAMING_PRELUDE}`;
          negativePrompt = FRAMING_NEGATIVE;
        } else if (elaboratePrompts) {
          prompt = elaborated;
          negativePrompt = BROLL_QUALITY_NEGATIVE;
        } else {
          prompt = `${elaborated}, ${BROLL_QUALITY_SUFFIX}`;
          negativePrompt = BROLL_QUALITY_NEGATIVE;
        }

        await logImagePrompt({
          pipelineRunId: payload.pipelineRunId,
          ...(payload.scriptId !== undefined && { scriptId: payload.scriptId }),
          shotIndex: shot.order,
          shotCount: shots.length,
          durationSec: shot.durationSec,
          ...(shot.motion !== undefined && { motion: shot.motion }),
          aspect,
          useIdentity,
          elaboratePrompts,
          refine,
          scene: shot.imagePrompt,
          narrationContext,
          stylePreference,
          elaboratedPrompt: elaborated,
          finalPrompt: prompt,
          negativePrompt: negativePrompt ?? '',
        });

        await generateAndPersist(rt, {
          persona,
          identity,
          checkFace,
          aspect,
          pipelineRunId: payload.pipelineRunId,
          prompt,
          negativePrompt,
          shotIndex: shot.order,
          shotDurationSec: shot.durationSec,
          shotTransitionIn: shot.transitionIn ?? 'cut',
          ...(shot.motion !== undefined && { shotMotion: shot.motion }),
          ...(elaboratePrompts && elaborated !== shot.imagePrompt && {
            originalPrompt: shot.imagePrompt,
          }),
          ...(refine && { refine: true }),
          ...(payload.scriptId !== undefined && { scriptId: payload.scriptId }),
        });
      }
      await afterImages();
      return;
    }

    // SINGLE-SHOT (legacy short-form) path. The route already injected
    // FRAMING_PRELUDE into payload.prompt and FRAMING_NEGATIVE — we
    // forward them as-is. Intentionally NOT logged to image-prompts.jsonl:
    // there's no operator-written `scene` to govern here (the full
    // composed prompt arrives as `payload.prompt`), and the noise
    // drowns out the real long-form entries.
    await generateAndPersist(rt, {
      persona,
      identity,
      checkFace,
      aspect,
      pipelineRunId: payload.pipelineRunId,
      prompt: payload.prompt,
      ...(payload.negativePrompt !== undefined && { negativePrompt: payload.negativePrompt }),
      ...(payload.seed !== undefined && { seed: payload.seed }),
      ...(payload.count !== undefined && { count: payload.count }),
      ...(payload.scriptId !== undefined && { scriptId: payload.scriptId }),
    });
    await afterImages();
  });
}

interface GenerateInput {
  persona: { id: PersonaId; tenantId: TenantId };
  identity: IdentityRef | undefined;
  /** False when the script is made without the persona's face: the image
   *  is stored as validated and no face check is queued for it. */
  checkFace: boolean;
  aspect: AspectRatio;
  pipelineRunId: PipelineRunId;
  prompt: string;
  /** When elaborateImagePrompts is on, this is the operator's
   *  pre-elaboration text. Stamped onto asset.metadata so reviewers
   *  can compare what the operator wrote vs what SDXL actually saw. */
  originalPrompt?: string;
  negativePrompt?: string;
  seed?: number;
  count?: number;
  /** Forwarded to the image adapter (ComfyUI) — when true, the
   *  adapter applies its quality-refinement pass (hi-res fix at 1.5×,
   *  denoise 0.4). Adds ~50% gen time per shot. */
  refine?: boolean;
  shotIndex?: number;
  shotDurationSec?: number;
  shotTransitionIn?: 'cut' | 'fade';
  shotMotion?: 'static' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
  /** Forwarded to the chained identity worker so it can fire composite
   *  via maybeEnqueueComposite when the run is ready. */
  scriptId?: ScriptId;
}

/**
 * Generates N images via the image provider, materializes the bytes,
 * persists them as ImageAssets, and chains identity validation when the
 * script uses the persona's face. Used by both single-shot and
 * multi-shot paths.
 */
async function generateAndPersist(rt: Runtime, input: GenerateInput): Promise<void> {
  const result = await rt.router.call<
    ImageProvider,
    { storagePath: string; width: number; height: number; model: string }[]
  >(
    {
      capability: 'image',
      context: {
        tenantId: input.persona.tenantId,
        personaId: input.persona.id,
        pipelineRunId: input.pipelineRunId,
      },
    },
    async (adapter) => {
      const generationInput = {
        prompt: input.prompt,
        ...(input.negativePrompt !== undefined && { negativePrompt: input.negativePrompt }),
        aspect: input.aspect,
        count: Math.max(1, input.count ?? 1),
        ...(input.seed !== undefined && { seed: input.seed }),
        ...(input.refine !== undefined && { refine: input.refine }),
        context: {
          tenantId: input.persona.tenantId,
          personaId: input.persona.id,
          pipelineRunId: input.pipelineRunId,
        },
      };
      const out = input.identity
        ? await adapter.generateImageWithIdentity(generationInput, input.identity)
        : await adapter.generateImage(generationInput);
      return {
        data: out.data.images.map((img) => ({
          storagePath: img.storagePath,
          width: img.width,
          height: img.height,
          model: img.model,
        })),
        telemetry: out.telemetry,
      };
    },
  );

  const storage = rt.registry.get<StorageProvider>(
    'storage',
    rt.registry.fallbackChain('storage')[0] ?? 'mock',
  );

  for (const img of result.data) {
    const key = storageKey({
      tenantId: input.persona.tenantId,
      personaId: input.persona.id,
      pipelineRunId: input.pipelineRunId,
      stage: 'image',
      filename: `${newPrefixedId('img')}.png`,
    });
    const existing = await rt.persistence.assets.findByDeterministicKey(key);
    if (existing) continue;
    const body = await materializeAssetBody(img.storagePath);
    await storage.put({ path: key, body, contentType: 'image/png' });

    // Multi-shot metadata lives on the asset so the composite worker
    // can order shots and know each one's screen time without
    // re-querying the script row. Aspect is also stamped here so the
    // composite picks the right output dimensions per video instead of
    // hardcoding 9:16.
    const metadata: Record<string, unknown> = {
      sourceUrl: img.storagePath,
      aspect: input.aspect,
    };
    if (input.shotIndex !== undefined) metadata['shotIndex'] = input.shotIndex;
    if (input.shotDurationSec !== undefined) metadata['shotDurationSec'] = input.shotDurationSec;
    if (input.shotTransitionIn !== undefined) metadata['shotTransitionIn'] = input.shotTransitionIn;
    if (input.shotMotion !== undefined) metadata['shotMotion'] = input.shotMotion;
    if (input.originalPrompt !== undefined) metadata['originalPrompt'] = input.originalPrompt;

    const baseAsset: Asset = {
      id: newPrefixedId('a'),
      tenantId: input.persona.tenantId,
      personaId: input.persona.id,
      pipelineRunId: input.pipelineRunId,
      type: 'image',
      stage: 'image',
      status: input.checkFace ? 'generated' : 'validated',
      storagePath: key,
      mimeType: 'image/png',
      source: { vendor: 'image', model: img.model, prompt: input.prompt },
      metadata,
      createdAt: new Date().toISOString(),
    };
    const imageAsset: ImageAsset = {
      ...baseAsset,
      type: 'image',
      width: img.width,
      height: img.height,
    };
    const created = await rt.persistence.assets.create(imageAsset);
    await rt.pipeline.audit(
      input.persona.tenantId,
      'system',
      'asset.generated',
      'Asset',
      created.id,
      {
        stage: 'image',
        prompt: input.prompt,
        ...(input.shotIndex !== undefined && { shotIndex: input.shotIndex }),
      },
    );
    if (!input.checkFace) continue;
    // Chain into identity validation. Forward scriptId so the
    // identity worker can pass it along when it eventually fires
    // composite via maybeEnqueueComposite.
    await rt.pipeline.enqueueStage({
      stage: 'identity',
      pipelineRunId: input.pipelineRunId,
      tenantId: input.persona.tenantId,
      personaId: input.persona.id,
      payload: {
        tenantId: input.persona.tenantId,
        personaId: input.persona.id,
        assetId: created.id,
        ...(input.scriptId !== undefined && { scriptId: input.scriptId }),
      },
    });
  }
}

/**
 * Pull the script's `shots` array if there is one. Returns empty
 * array for short-form scripts or when scriptId isn't provided.
 */
async function resolveShots(rt: Runtime, scriptId?: ScriptId): Promise<Shot[]> {
  if (!scriptId) return [];
  const script = await rt.persistence.scripts.findById(scriptId);
  if (!script) return [];
  const shots = script.structure.shots ?? [];
  // Defensive sort by order, in case persistence returned them shuffled.
  return [...shots].sort((a, b) => a.order - b.order);
}

/**
 * Build an `IdentityRef` for the persona by reading its `VisualIdentity` row,
 * fetching the bytes of each referenced image asset from storage, and packing
 * them into the shape the image adapter expects. Returns `undefined` when the
 * persona has no visual identity configured (text-only generation).
 */
async function resolveIdentityRef(
  rt: Runtime,
  personaId: string,
): Promise<IdentityRef | undefined> {
  const visualIdentity = await rt.persistence.visualIdentities.findByPersona(personaId);
  if (!visualIdentity || visualIdentity.referenceAssetIds.length === 0) {
    return undefined;
  }
  const storage = rt.registry.get<StorageProvider>(
    'storage',
    rt.registry.fallbackChain('storage')[0] ?? 'mock',
  );
  const referenceImages: Buffer[] = [];
  const referenceRoles: NonNullable<IdentityRef['referenceRoles']> = [];
  for (let i = 0; i < visualIdentity.referenceAssetIds.length; i++) {
    const assetId = visualIdentity.referenceAssetIds[i] as string;
    const asset = await rt.persistence.assets.findById(assetId);
    if (!asset) {
      rt.logger.warn({ assetId }, 'visual identity references missing asset; skipping');
      continue;
    }
    try {
      const obj = await storage.get(asset.storagePath);
      referenceImages.push(obj.body);
      referenceRoles.push(visualIdentity.referenceRoles?.[i] ?? 'any');
    } catch (error: unknown) {
      rt.logger.warn(
        { assetId, storagePath: asset.storagePath, err: (error as Error).message },
        'could not read reference image bytes; skipping',
      );
    }
  }
  if (referenceImages.length === 0) return undefined;
  return {
    personaId,
    visualIdentityId: visualIdentity.id,
    referenceImages,
    referenceRoles,
  };
}

/**
 * Call the LLM with the `images.elaborate` prompt template to expand a
 * short operator-written scene description into a full SDXL prompt
 * (lighting + framing + mood + style + technical-quality tags). Falls
 * back to the original scene text if the LLM call fails — never block
 * the render on a prompt-elaboration glitch.
 *
 * The LLM is now given THREE inputs so the result is on-topic + on-style:
 *   - scene:            the operator's short description (the visual subject)
 *   - narrationContext: what the narrator is saying when this shot is on screen
 *   - stylePreference:  the consistent aesthetic across the whole video
 *                       (e.g. "comic book illustration, vibrant colors")
 */
async function elaborateImagePrompt(
  rt: Runtime,
  input: {
    scene: string;
    aspect: string;
    stylePreference?: string;
    narrationContext?: string;
    shotIndex?: number;
    shotCount?: number;
    tenantId: TenantId;
    personaId: PersonaId;
    pipelineRunId: PipelineRunId;
  },
): Promise<string> {
  try {
    const rendered = await rt.prompts.render(
      'images.elaborate',
      {
        scene: input.scene,
        aspect: input.aspect,
        stylePreference: input.stylePreference ?? '',
        narrationContext: input.narrationContext ?? '',
        shotIndex: input.shotIndex ?? 0,
        shotCount: input.shotCount ?? 1,
      },
      { tenantId: input.tenantId },
    );
    const result = await rt.router.call<LLMProvider, { content: string }>(
      {
        capability: 'llm',
        context: {
          tenantId: input.tenantId,
          personaId: input.personaId,
          pipelineRunId: input.pipelineRunId,
          prompt: {
            templateId: rendered.templateId,
            version: rendered.templateVersion,
            hash: rendered.hash,
          },
        },
      },
      async (adapter) => {
        const out = await adapter.generateText({
          prompt: rendered.rendered,
          ...(rendered.systemPrompt !== undefined && { systemPrompt: rendered.systemPrompt }),
          temperature: 0.7,
          maxTokens: 256,
          context: {
            tenantId: input.tenantId,
            personaId: input.personaId,
            pipelineRunId: input.pipelineRunId,
          },
        });
        return { data: { content: out.data.content }, telemetry: out.telemetry };
      },
    );
    const cleaned = result.data.content
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\n+/g, ' ')
      .trim();
    if (cleaned.length === 0) return input.scene;
    return cleaned;
  } catch (error: unknown) {
    rt.logger.warn(
      {
        scene: input.scene.slice(0, 80),
        err: error instanceof Error ? error.message : 'unknown',
      },
      'image: elaborate-prompt LLM call failed, using original scene text',
    );
    return input.scene;
  }
}

/**
 * Slice a string at character-based proportional boundaries, snapping
 * to the nearest sentence end so the slice is grammatical. Used to
 * give the LLM elaborator the segment of narration being read while
 * a particular shot is on screen.
 *
 * Example: full="A. B. C. D. E." and (start=0.4, end=0.6) → "C."
 */
function sliceProportional(full: string, startFrac: number, endFrac: number): string {
  if (full.length === 0) return '';
  const len = full.length;
  const rawStart = Math.floor(len * Math.max(0, Math.min(1, startFrac)));
  const rawEnd = Math.floor(len * Math.max(0, Math.min(1, endFrac)));
  // Snap to sentence boundaries: search forward from rawStart for the
  // nearest space, and from rawEnd for the next sentence terminator.
  const startSnap = full.indexOf(' ', rawStart);
  const start = startSnap === -1 || startSnap > rawStart + 80 ? rawStart : startSnap + 1;
  const sentenceEnd = full.slice(rawEnd).search(/[.!?]\s/);
  const end = sentenceEnd === -1 ? rawEnd : rawEnd + sentenceEnd + 1;
  return full.slice(start, end).trim();
}
