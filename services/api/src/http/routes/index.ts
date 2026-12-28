import { readFile } from 'node:fs/promises';
import { newPrefixedId, NotFoundError, ValidationError } from '@aivg/core';
import {
  analyticsMetricsSchema,
  approveReviewRequest,
  createContentIdeasRequest,
  createPersonaRequest,
  createRenderJobRequest,
  createScheduleRequest,
  createScriptRequest,
  generateImageRequest,
  generateVideoRequest,
  generateVoiceRequest,
  importScriptRequest,
  publishPostRequest,
  rejectReviewRequest,
} from '@aivg/contracts';
import type {
  AnalyticsSnapshot,
  ContentIdea,
  ContentIdeaId,
  ImageAsset,
  Persona,
  PipelineRunId,
  PublishingAccount,
  PublishingSchedule,
  ReviewTask,
  Script,
  ScriptId,
  Shot,
  VoiceProfile,
} from '@aivg/domain';
import { shotAnchorProblem } from '@aivg/domain';
import type { StorageProvider, VoiceProvider } from '@aivg/providers';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../auth/middleware.js';
import type { AppDependencies } from '../../composition.js';

/**
 * Detect image MIME type from the first bytes of the buffer (magic numbers).
 * Returns null if the bytes don't look like a supported image format.
 */
function detectImageMime(bytes: Buffer): { contentType: string; ext: string } | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  ) {
    return { contentType: 'image/png', ext: 'png' };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: 'image/jpeg', ext: 'jpg' };
  }
  // WebP: RIFF ???? WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { contentType: 'image/webp', ext: 'webp' };
  }
  return null;
}

export async function registerAllRoutes(
  app: FastifyInstance,
  rt: AppDependencies,
): Promise<void> {
  // ---------- Personas ----------
  app.post('/personas', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = createPersonaRequest.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid persona request', { details: { issues: parsed.error.issues } });
    }
    const existing = await rt.persistence.personas.findByHandle(ctx.tenantId, parsed.data.handle);
    if (existing) throw new ValidationError(`Handle "${parsed.data.handle}" already in use`);
    const persona: Persona = {
      id: newPrefixedId('p'),
      tenantId: ctx.tenantId,
      handle: parsed.data.handle,
      displayName: parsed.data.displayName,
      niche: parsed.data.niche,
      status: 'draft',
      activeVersionId: null,
      reviewPolicy: parsed.data.reviewPolicy as Persona['reviewPolicy'],
      vendorPolicy: parsed.data.vendorPolicy as Persona['vendorPolicy'],
      ...(parsed.data.fictionalDisclosure !== undefined && {
        fictionalDisclosure: parsed.data.fictionalDisclosure,
      }),
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.personas.create(persona);
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'persona.created', 'Persona', persona.id, {});
    reply.status(201).send(persona);
  });

  app.get('/personas', async (request) => {
    const ctx = requireAuth(request);
    return rt.persistence.personas.list(ctx.tenantId);
  });

  app.get('/personas/:id', async (request) => {
    const ctx = requireAuth(request);
    const { id } = request.params as { id: string };
    const persona = await rt.persistence.personas.findById(ctx.tenantId, id);
    if (!persona) throw new NotFoundError(`Persona not found: ${id}`);
    return persona;
  });

  app.post('/personas/:id/activate', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const persona = await rt.persistence.personas.findById(ctx.tenantId, id);
    if (!persona) throw new NotFoundError('Persona not found');
    const updated = await rt.persistence.personas.update({ ...persona, status: 'active' });
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'persona.activated', 'Persona', persona.id, {});
    return updated;
  });

  // ---------- Visual identity (IPAdapter reference set) ----------
  app.post('/personas/:id/visual-identity', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const body = z
      .object({
        referenceAssetIds: z.array(z.string()).min(1).max(10),
        // Per-ref role tag, parallel array. When omitted, every ref defaults
        // to 'any' (back-compat: pre-roles behaviour where InstantID and
        // IPAdapter both saw all refs).
        referenceRoles: z.array(z.enum(['face', 'body', 'any'])).optional(),
        descriptors: z.record(z.string(), z.unknown()).default({}),
      })
      .refine(
        (v) => !v.referenceRoles || v.referenceRoles.length === v.referenceAssetIds.length,
        { message: 'referenceRoles, when provided, must have the same length as referenceAssetIds' },
      )
      .parse(request.body);
    const persona = await rt.persistence.personas.findById(ctx.tenantId, id);
    if (!persona) throw new NotFoundError('Persona not found');

    // Verify every referenced asset exists and belongs to this tenant.
    for (const assetId of body.referenceAssetIds) {
      const asset = await rt.persistence.assets.findById(assetId);
      if (!asset || asset.tenantId !== ctx.tenantId) {
        throw new NotFoundError(`Reference asset not found in tenant: ${assetId}`);
      }
      if (asset.type !== 'image') {
        throw new ValidationError(`Asset ${assetId} is not an image (type=${asset.type})`);
      }
    }

    // Upsert: either update the existing visual identity or create a new one.
    const existing = await rt.persistence.visualIdentities.findByPersona(persona.id);
    const visualIdentity = existing
      ? await rt.persistence.visualIdentities.update({
          ...existing,
          referenceAssetIds: body.referenceAssetIds,
          ...(body.referenceRoles && { referenceRoles: body.referenceRoles }),
          descriptors: body.descriptors,
        })
      : await rt.persistence.visualIdentities.create({
          id: newPrefixedId('vi'),
          personaId: persona.id,
          referenceAssetIds: body.referenceAssetIds,
          ...(body.referenceRoles && { referenceRoles: body.referenceRoles }),
          descriptors: body.descriptors,
        });

    await rt.pipeline.audit(
      ctx.tenantId,
      ctx.actorId,
      'persona.activated',
      'VisualIdentity',
      visualIdentity.id,
      { referenceCount: body.referenceAssetIds.length },
    );
    reply.status(201).send(visualIdentity);
  });

  app.get('/personas/:id/visual-identity', async (request) => {
    const ctx = requireAuth(request);
    const { id } = request.params as { id: string };
    const persona = await rt.persistence.personas.findById(ctx.tenantId, id);
    if (!persona) throw new NotFoundError('Persona not found');
    const vi = await rt.persistence.visualIdentities.findByPersona(persona.id);
    if (!vi) throw new NotFoundError('No visual identity configured for this persona');
    return vi;
  });

  /**
   * One-shot endpoint: take 1–10 image file paths from the local filesystem,
   * import them as Asset rows, and register them as the persona's
   * VisualIdentity. Designed for two cases:
   *  1. Reuse generated images across restarts (in-memory persistence loses
   *     Asset rows but the PNGs in `infra/comfyui/output/` persist).
   *  2. Use photos of a real person, with their consent — the operator drops them in
   *     a folder and points the suite at them.
   *
   * Security: paths are read with the suite's own UID. In dev that means
   * "anything your user can read"; do NOT expose this endpoint publicly without
   * adding allow-list path validation.
   */
  app.post('/personas/:id/visual-identity-from-paths', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const body = z
      .object({
        paths: z.array(z.string().min(1)).min(1).max(10),
        // Optional parallel array. Tag each path so the provider routes the
        // ref correctly: 'face' for tight portraits (→ InstantID),
        // 'body' for full/half-body shots (→ IPAdapter), 'any' for both.
        roles: z.array(z.enum(['face', 'body', 'any'])).optional(),
        descriptors: z.record(z.string(), z.unknown()).default({}),
      })
      .refine(
        (v) => !v.roles || v.roles.length === v.paths.length,
        { message: 'roles, when provided, must have the same length as paths' },
      )
      .parse(request.body);
    const persona = await rt.persistence.personas.findById(ctx.tenantId, id);
    if (!persona) throw new NotFoundError('Persona not found');

    const storage = rt.registry.get<StorageProvider>(
      'storage',
      rt.registry.fallbackChain('storage')[0] ?? 'mock',
    );

    const createdAssetIds: string[] = [];
    const created: { id: string; storagePath: string; sourcePath: string }[] = [];

    for (const sourcePath of body.paths) {
      let bytes: Buffer;
      try {
        bytes = await readFile(sourcePath);
      } catch (error: unknown) {
        throw new ValidationError(`Cannot read file: ${sourcePath} (${(error as Error).message})`);
      }
      const mime = detectImageMime(bytes);
      if (!mime) {
        throw new ValidationError(`File is not a supported image (PNG/JPEG/WebP): ${sourcePath}`);
      }
      const filename = `${newPrefixedId('ref')}.${mime.ext}`;
      const storagePath = `tenants/${ctx.tenantId}/personas/${persona.id}/references/${filename}`;
      await storage.put({ path: storagePath, body: bytes, contentType: mime.contentType });

      const asset: ImageAsset = {
        id: newPrefixedId('a'),
        tenantId: ctx.tenantId,
        personaId: persona.id,
        // Synthetic pipelineRunId: references are not part of any
        // generation run; mark the Asset row so downstream queries can
        // distinguish reference uploads from generated artifacts.
        pipelineRunId: 'ref_upload' as PipelineRunId,
        type: 'image',
        stage: 'image',
        status: 'validated',
        storagePath,
        mimeType: mime.contentType,
        sizeBytes: bytes.length,
        source: { vendor: 'upload', model: 'manual', prompt: `Reference: ${sourcePath}` },
        metadata: { sourcePath, useCase: 'reference' },
        // Width/height not extracted (would need an image-decoding lib);
        // leave as 0 — the IPAdapter doesn't need them.
        width: 0,
        height: 0,
        createdAt: new Date().toISOString(),
      };
      const stored = await rt.persistence.assets.create(asset);
      createdAssetIds.push(stored.id);
      created.push({ id: stored.id, storagePath, sourcePath });
    }

    const existing = await rt.persistence.visualIdentities.findByPersona(persona.id);
    const visualIdentity = existing
      ? await rt.persistence.visualIdentities.update({
          ...existing,
          referenceAssetIds: createdAssetIds,
          ...(body.roles && { referenceRoles: body.roles }),
          descriptors: body.descriptors,
        })
      : await rt.persistence.visualIdentities.create({
          id: newPrefixedId('vi'),
          personaId: persona.id,
          referenceAssetIds: createdAssetIds,
          ...(body.roles && { referenceRoles: body.roles }),
          descriptors: body.descriptors,
        });

    await rt.pipeline.audit(
      ctx.tenantId,
      ctx.actorId,
      'persona.activated',
      'VisualIdentity',
      visualIdentity.id,
      { source: 'paths', count: body.paths.length },
    );
    reply.status(201).send({ visualIdentity, assets: created });
  });

  // ---------- Voice profile (XTTS / cloud TTS reference) ----------
  app.get('/personas/:id/voice-profile', async (request) => {
    const ctx = requireAuth(request);
    const { id } = request.params as { id: string };
    const persona = await rt.persistence.personas.findById(ctx.tenantId, id);
    if (!persona) throw new NotFoundError('Persona not found');
    const profile = await rt.persistence.voiceProfiles.findByPersona(persona.id);
    if (!profile) throw new NotFoundError('No voice profile configured for this persona');
    return profile;
  });

  /**
   * Register a voice profile by uploading a sample WAV from disk to the
   * configured voice provider (XTTS for local, ElevenLabs for cloud, etc.).
   * Mirrors the visual-identity-from-paths flow for symmetry.
   *
   * Body:
   *   path:     absolute path to a WAV (6-30 s, mono 22050 Hz preferred)
   *   language: optional default language for synthesis (default 'en')
   *   settings: optional voice tuning ({ speed?, pitch?, style? })
   *
   * Security: same as visual-identity-from-paths — paths are read with
   * the suite's UID. Don't expose publicly without an allow-list.
   */
  app.post('/personas/:id/voice-profile-from-path', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const body = z
      .object({
        path: z.string().min(1),
        language: z.string().default('en'),
        settings: z
          .object({
            speed: z.number().optional(),
            pitch: z.number().optional(),
            style: z.string().optional(),
          })
          .default({}),
      })
      .parse(request.body);

    const persona = await rt.persistence.personas.findById(ctx.tenantId, id);
    if (!persona) throw new NotFoundError('Persona not found');

    // Voice cloning needs a REAL voice provider (cloning into mock is
    // useless). Walk the fallback chain and pick the first non-mock that
    // resolves; only fall back to mock if there's literally nothing else.
    const voiceProvider = (() => {
      const chain = rt.registry.fallbackChain('voice');
      for (const candidate of chain) {
        if (candidate === 'mock') continue;
        try {
          return rt.registry.get<VoiceProvider>('voice', candidate);
        } catch {
          // Not registered (e.g. local-xtts in chain but
          // LOCAL_VOICE_PROVIDER_ENABLED=false). Try the next.
        }
      }
      return rt.registry.get<VoiceProvider>('voice', 'mock');
    })();

    let cloneResult;
    try {
      cloneResult = await voiceProvider.cloneVoice({
        samplePaths: [body.path],
        label: persona.handle,
        context: {
          tenantId: ctx.tenantId,
          personaId: persona.id,
          ...(request.correlationId !== undefined && { correlationId: request.correlationId }),
        },
      });
    } catch (error: unknown) {
      throw new ValidationError(
        `Voice clone failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // Build settings object dropping undefined keys — exactOptionalPropertyTypes
    // refuses `number | undefined` where `number` is expected.
    const cleanSettings: VoiceProfile['settings'] = { language: body.language };
    if (body.settings.speed !== undefined) cleanSettings.speed = body.settings.speed;
    if (body.settings.pitch !== undefined) cleanSettings.pitch = body.settings.pitch;
    if (body.settings.style !== undefined) cleanSettings.style = body.settings.style;

    const existing = await rt.persistence.voiceProfiles.findByPersona(persona.id);
    const profile = existing
      ? await rt.persistence.voiceProfiles.update({
          ...existing,
          vendor: voiceProvider.vendor,
          vendorVoiceId: cloneResult.data.vendorVoiceId,
          settings: cleanSettings,
        })
      : await rt.persistence.voiceProfiles.create({
          id: newPrefixedId('vp'),
          personaId: persona.id,
          vendor: voiceProvider.vendor,
          vendorVoiceId: cloneResult.data.vendorVoiceId,
          settings: cleanSettings,
        });

    await rt.pipeline.audit(
      ctx.tenantId,
      ctx.actorId,
      'persona.activated',
      'VoiceProfile',
      profile.id,
      { source: 'path', vendor: voiceProvider.vendor, voiceId: cloneResult.data.vendorVoiceId },
    );

    reply.status(201).send({
      voiceProfile: profile,
      sample: { sourcePath: body.path },
    });
  });

  // ---------- Content ideas ----------
  app.post('/content-ideas', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = createContentIdeasRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid content-ideas request', { details: { issues: parsed.error.issues } });
    const persona = await rt.persistence.personas.findById(ctx.tenantId, parsed.data.personaId);
    if (!persona) throw new NotFoundError('Persona not found');
    const pipelineRunId = newPrefixedId('r');
    const job = await rt.pipeline.enqueueStage({
      stage: 'idea',
      pipelineRunId,
      tenantId: ctx.tenantId,
      personaId: persona.id,
      ...(request.correlationId !== undefined && { correlationId: request.correlationId }),
      payload: {
        tenantId: ctx.tenantId,
        personaId: persona.id,
        pipelineRunId,
        count: parsed.data.count,
        themes: parsed.data.themes,
      },
    });
    reply.status(202).send({ jobId: job.id, pipelineRunId, estimatedCount: parsed.data.count });
  });

  app.get('/content-ideas', async (request) => {
    const ctx = requireAuth(request);
    const { personaId } = request.query as { personaId?: string };
    if (!personaId) throw new ValidationError('personaId required');
    const persona = await rt.persistence.personas.findById(ctx.tenantId, personaId);
    if (!persona) throw new NotFoundError('Persona not found');
    return rt.persistence.contentIdeas.listByPersona(personaId);
  });

  app.post('/content-ideas/:id/approve', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const idea = await rt.persistence.contentIdeas.findById(id);
    if (!idea) throw new NotFoundError('Idea not found');
    const persona = await rt.persistence.personas.findById(ctx.tenantId, idea.personaId);
    if (!persona) throw new NotFoundError('Persona not in tenant');
    const updated: ContentIdea = { ...idea, status: 'approved' };
    await rt.persistence.contentIdeas.update(updated);
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'idea.approved', 'ContentIdea', idea.id, {});
    return updated;
  });

  // ---------- Scripts ----------
  app.post('/scripts', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = createScriptRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid script request', { details: { issues: parsed.error.issues } });
    const idea = await rt.persistence.contentIdeas.findById(parsed.data.ideaId);
    if (!idea) throw new NotFoundError('Idea not found');
    const persona = await rt.persistence.personas.findById(ctx.tenantId, idea.personaId);
    if (!persona) throw new NotFoundError('Persona not in tenant');
    const pipelineRunId = newPrefixedId('r');
    const job = await rt.pipeline.enqueueStage({
      stage: 'script',
      pipelineRunId,
      tenantId: ctx.tenantId,
      personaId: persona.id,
      payload: {
        tenantId: ctx.tenantId,
        personaId: persona.id,
        ideaId: idea.id,
        pipelineRunId,
        durationTargetSec: parsed.data.durationTargetSec,
        variants: parsed.data.variants,
        // Multi-shot path: when format=long_form the script worker uses
        // a different prompt template, parses shots[], and persists
        // them on Script.structure. Image worker downstream reads those
        // shots and generates one image per shot. Composite worker
        // detects multi-shot by metadata.shotIndex on the assets.
        format: parsed.data.format,
        ...(parsed.data.shotCount !== undefined && { shotCount: parsed.data.shotCount }),
        ...(parsed.data.useIdentity !== undefined && { useIdentity: parsed.data.useIdentity }),
      },
    });
    reply.status(202).send({ jobId: job.id, pipelineRunId });
  });

  app.get('/scripts/:id', async (request) => {
    requireAuth(request);
    const { id } = request.params as { id: string };
    const script = await rt.persistence.scripts.findById(id);
    if (!script) throw new NotFoundError('Script not found');
    return script;
  });

  /**
   * List scripts. Supports two query shapes:
   *   ?ideaId=<id>     → all variants generated from a single content idea
   *   ?personaId=<id>  → paginated list of every script for a persona
   * Without either, returns 400 — listing all scripts globally would be
   * unbounded.
   */
  app.get('/scripts', async (request) => {
    const ctx = requireAuth(request);
    const query = request.query as { ideaId?: string; personaId?: string; cursor?: string; limit?: string };
    if (query.ideaId) {
      const items = await rt.persistence.scripts.listByIdea(query.ideaId);
      return { items };
    }
    if (query.personaId) {
      // Verify the persona belongs to the caller's tenant before listing.
      const persona = await rt.persistence.personas.findById(ctx.tenantId, query.personaId);
      if (!persona) throw new NotFoundError('Persona not found');
      return rt.persistence.scripts.listByPersona(query.personaId, {
        ...(query.cursor !== undefined && { cursor: query.cursor }),
        ...(query.limit !== undefined && { limit: parseInt(query.limit, 10) }),
      });
    }
    throw new ValidationError('GET /scripts requires either ideaId or personaId query parameter');
  });

  // ---------- /scripts/import ----------
  // Pre-baked script import. Operator supplies the full structure
  // (hook/beats/cta + shots + per-shot imagePrompts + duration).
  // No LLM call. Bypass for scripts/run-from-spec.sh and any other
  // tool that wants total control over what gets generated.
  //
  // Creates: a synthetic ContentIdea (so the FK is satisfied + the
  // operator can browse it later) and a Script with status='draft'.
  // Caller still needs to /scripts/:id/approve and POST /render-jobs.
  /**
   * Refuse a caption style the app cannot make. The styles that show the
   * words one by one take their timing from the Whisper service. Without it
   * the captions stage fails, and that is the last stage: the images and the
   * voice would be generated first, for minutes, before anyone was told.
   */
  function assertCaptionStyleAvailable(style: string | undefined): void {
    if (style === undefined || !style.startsWith('tiktok-')) return;
    const hasWhisper = rt.registry
      .list('subtitle')
      .some((adapter) => adapter.vendor === 'local-whisper-subtitle');
    if (hasWhisper) return;
    throw new ValidationError(
      `The caption style "${style}" shows the words one by one and needs the Whisper service, which is not enabled in this app. ` +
        'Use "classic", which works without it, or leave captionStyle out. ' +
        'To enable Whisper, run infra/whisper/scripts/start.sh and set LOCAL_WHISPER_PROVIDER_ENABLED=true and WHISPER_BASE_URL in .env.',
    );
  }

  app.post('/scripts/import', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = importScriptRequest.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid import-script request', {
        details: { issues: parsed.error.issues },
      });
    }
    assertCaptionStyleAvailable(parsed.data.structure.captionStyle);
    // Shots that say where in the narration they start have to do so in
    // order, from the hook on.
    const anchorProblem = shotAnchorProblem(parsed.data.structure);
    if (anchorProblem !== undefined) throw new ValidationError(anchorProblem);
    const persona = await rt.persistence.personas.findByHandle(
      ctx.tenantId,
      parsed.data.personaHandle,
    );
    if (!persona) {
      throw new NotFoundError(`Persona not found: ${parsed.data.personaHandle}`);
    }

    // Synthetic Idea — no LLM, just a row to anchor the Script.
    const ideaId = newPrefixedId('i') as ContentIdeaId;
    const idea: ContentIdea = {
      id: ideaId,
      personaId: persona.id,
      title: parsed.data.ideaTitle,
      summary: parsed.data.ideaSummary,
      themes: parsed.data.ideaThemes,
      status: 'approved',
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.contentIdeas.create(idea);

    // Strip undefined optionals so the Script.structure conforms to
    // exactOptionalPropertyTypes. Zod parses `optional()` as
    // `field?: T | undefined`; the domain type is `field?: T`.
    const s = parsed.data.structure;
    const cleanShots = s.shots?.map((sh) => {
      const out: Shot = {
        order: sh.order,
        imagePrompt: sh.imagePrompt,
        durationSec: sh.durationSec,
      };
      if (sh.transitionIn !== undefined) out.transitionIn = sh.transitionIn;
      if (sh.dialogText !== undefined) out.dialogText = sh.dialogText;
      if (sh.motion !== undefined) out.motion = sh.motion;
      if (sh.startsAt !== undefined) out.startsAt = sh.startsAt;
      return out;
    });
    const structure: Script['structure'] = {
      hook: s.hook,
      beats: s.beats,
      cta: s.cta,
      ...(cleanShots !== undefined && { shots: cleanShots }),
      ...(s.musicMood !== undefined && { musicMood: s.musicMood }),
      ...(s.musicVolume !== undefined && { musicVolume: s.musicVolume }),
      ...(s.aspect !== undefined && { aspect: s.aspect }),
      ...(s.useIdentity !== undefined && { useIdentity: s.useIdentity }),
      ...(s.elaborateImagePrompts !== undefined && {
        elaborateImagePrompts: s.elaborateImagePrompts,
      }),
      ...(s.stylePreference !== undefined && { stylePreference: s.stylePreference }),
      ...(s.captionStyle !== undefined && { captionStyle: s.captionStyle }),
      ...(s.refineImages !== undefined && { refineImages: s.refineImages }),
      ...(s.language !== undefined && { language: s.language }),
    };
    const scriptId = newPrefixedId('s') as ScriptId;
    const script: Script = {
      id: scriptId,
      ideaId,
      personaId: persona.id,
      version: 1,
      structure,
      durationTargetSec: parsed.data.durationTargetSec,
      status: 'draft',
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.scripts.create(script);
    await rt.pipeline.audit(
      ctx.tenantId,
      ctx.actorId,
      'script.imported',
      'Script',
      scriptId,
      {
        ideaId,
        shotCount: parsed.data.structure.shots?.length ?? 0,
        aspect: parsed.data.structure.aspect ?? '9:16',
        useIdentity: parsed.data.structure.useIdentity ?? true,
      },
    );
    reply.status(201).send({ scriptId, ideaId, personaId: persona.id });
  });

  app.post('/scripts/:id/approve', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const script = await rt.persistence.scripts.findById(id);
    if (!script) throw new NotFoundError('Script not found');
    const updated: Script = { ...script, status: 'approved' };
    await rt.persistence.scripts.update(updated);
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'script.approved', 'Script', script.id, {});
    return updated;
  });

  // ---------- Asset generation triggers ----------
  app.post('/assets/image', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = generateImageRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid image request', { details: { issues: parsed.error.issues } });
    const persona = await rt.persistence.personas.findById(ctx.tenantId, parsed.data.personaId);
    if (!persona) throw new NotFoundError('Persona not found');
    const pipelineRunId = newPrefixedId('r');
    const job = await rt.pipeline.enqueueStage({
      stage: 'image',
      pipelineRunId,
      tenantId: ctx.tenantId,
      personaId: persona.id,
      payload: {
        tenantId: ctx.tenantId,
        personaId: persona.id,
        pipelineRunId,
        prompt: parsed.data.prompt,
        ...(parsed.data.negativePrompt !== undefined && {
          negativePrompt: parsed.data.negativePrompt,
        }),
        aspect: parsed.data.aspect,
        count: parsed.data.count,
        ...(parsed.data.seed !== undefined && { seed: parsed.data.seed }),
      },
    });
    reply.status(202).send({ jobId: job.id, pipelineRunId });
  });

  app.post('/assets/voice', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = generateVoiceRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid voice request', { details: { issues: parsed.error.issues } });
    const script = await rt.persistence.scripts.findById(parsed.data.scriptId);
    if (!script) throw new NotFoundError('Script not found');
    const persona = await rt.persistence.personas.findById(ctx.tenantId, parsed.data.personaId);
    if (!persona) throw new NotFoundError('Persona not found');
    const pipelineRunId = newPrefixedId('r');
    const job = await rt.pipeline.enqueueStage({
      stage: 'voice',
      pipelineRunId,
      tenantId: ctx.tenantId,
      personaId: persona.id,
      payload: {
        tenantId: ctx.tenantId,
        personaId: persona.id,
        scriptId: script.id,
        pipelineRunId,
        language: parsed.data.language,
      },
    });
    reply.status(202).send({ jobId: job.id, pipelineRunId });
  });

  app.post('/assets/video', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = generateVideoRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid video request', { details: { issues: parsed.error.issues } });
    const script = await rt.persistence.scripts.findById(parsed.data.scriptId);
    if (!script) throw new NotFoundError('Script not found');
    const persona = await rt.persistence.personas.findById(ctx.tenantId, parsed.data.personaId);
    if (!persona) throw new NotFoundError('Persona not found');
    const pipelineRunId = newPrefixedId('r');
    const job = await rt.pipeline.enqueueStage({
      stage: 'video',
      pipelineRunId,
      tenantId: ctx.tenantId,
      personaId: persona.id,
      payload: {
        tenantId: ctx.tenantId,
        personaId: persona.id,
        scriptId: script.id,
        pipelineRunId,
        mode: parsed.data.mode,
      },
    });
    reply.status(202).send({ jobId: job.id, pipelineRunId });
  });

  app.get('/assets/:id', async (request) => {
    requireAuth(request);
    const { id } = request.params as { id: string };
    const asset = await rt.persistence.assets.findById(id);
    if (!asset) throw new NotFoundError('Asset not found');
    const storage = rt.registry.get<StorageProvider>(
      'storage',
      rt.registry.fallbackChain('storage')[0] ?? 'mock',
    );
    const signedUrl = await storage.signedUrl({ path: asset.storagePath, ttlSec: rt.config.STORAGE_SIGNED_URL_TTL_SEC });
    return { ...asset, signedUrl };
  });

  /**
   * List assets produced by a render run. Required to find generated
   * audio/image assets after a `POST /assets/voice` (etc.) returns its
   * pipelineRunId. Optional `type` filter (image|audio|video).
   *
   * Listing by personaId across all runs is deferred — needs a new
   * `listByPersona` on the repo port. Walk via pipelineRunId for now.
   */
  app.get('/assets', async (request) => {
    requireAuth(request);
    const query = request.query as { pipelineRunId?: string; type?: string };
    if (!query.pipelineRunId) {
      throw new ValidationError('GET /assets requires pipelineRunId query parameter');
    }
    const items = await rt.persistence.assets.listByPipelineRun(query.pipelineRunId);
    const filtered = query.type ? items.filter((a) => a.type === query.type) : items;
    return { items: filtered };
  });

  // ---------- Render jobs (full pipeline run) ----------
  app.post('/render-jobs', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = createRenderJobRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid render-job request', { details: { issues: parsed.error.issues } });
    const script = await rt.persistence.scripts.findById(parsed.data.scriptId);
    if (!script) throw new NotFoundError('Script not found');
    const persona = await rt.persistence.personas.findById(ctx.tenantId, script.personaId);
    if (!persona) throw new NotFoundError('Persona not in tenant');
    // A script stored before Whisper was turned off, or by another route.
    assertCaptionStyleAvailable(script.structure.captionStyle);
    const pipelineRunId = newPrefixedId('r');
    // Kick off image + voice in parallel; composite worker will pick up both later.
    //
    // Framing prelude/negative force a usable persona shot. SDXL given just
    // the script hook (a spoken line like "Te cuento por qué Tilcara es magia")
    // hallucinates pose freely — random back-of-head, side-profile, full-body,
    // occluded face. We prepend explicit pose/composition hints and forbid
    // back/side framings via the negative prompt. InstantID still drives
    // identity from the persona's reference photos; this just constrains the
    // pose envelope SDXL works in.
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

    await rt.pipeline.enqueueStage({
      stage: 'image',
      pipelineRunId,
      tenantId: ctx.tenantId,
      personaId: persona.id,
      payload: {
        tenantId: ctx.tenantId,
        personaId: persona.id,
        scriptId: script.id,
        pipelineRunId,
        prompt: `${FRAMING_PRELUDE}, ${script.structure.hook}`,
        negativePrompt: FRAMING_NEGATIVE,
        aspect: '9:16',
        count: 1,
        ...(parsed.data.seed !== undefined && { seed: parsed.data.seed }),
      },
    });
    await rt.pipeline.enqueueStage({
      stage: 'voice',
      pipelineRunId,
      tenantId: ctx.tenantId,
      personaId: persona.id,
      payload: {
        tenantId: ctx.tenantId,
        personaId: persona.id,
        scriptId: script.id,
        pipelineRunId,
        ...(script.structure.language !== undefined && {
          language: script.structure.language,
        }),
      },
    });
    // Composite is enqueued with an initial delay; if upstream image/audio
    // Composite + subtitle are NO LONGER enqueued from here. They are
    // event-driven now: identity/voice workers fire composite via
    // maybeEnqueueComposite() when all upstream inputs are ready, and
    // composite fires subtitle when its mp4 lands. This eliminates the
    // delayMs+TransientError-retry guessing that broke long-form
    // (subtitle exhausting attempts before composite was ready).
    //
    // Lipsync stays best-effort: enqueued here in parallel with image+voice.
    // It does not gate composite (composite uses static image when lipsync
    // hasn't produced a VideoAsset by the time it runs).
    const lipsyncEnabled =
      rt.config.LOCAL_LIPSYNC_PROVIDER_ENABLED && Boolean(rt.config.WAV2LIP_BASE_URL);
    if (lipsyncEnabled) {
      await rt.pipeline.enqueueStage({
        stage: 'lipsync',
        pipelineRunId,
        tenantId: ctx.tenantId,
        personaId: persona.id,
        delayMs: rt.config.COMPOSITE_INITIAL_DELAY_MS,
        payload: { tenantId: ctx.tenantId, personaId: persona.id, pipelineRunId },
      });
    }
    reply.status(202).send({ pipelineRunId });
  });

  app.get('/render-jobs/:pipelineRunId', async (request) => {
    requireAuth(request);
    const { pipelineRunId } = request.params as { pipelineRunId: string };
    const jobs = await rt.persistence.renderJobs.listByPipelineRun(pipelineRunId);
    const assets = await rt.persistence.assets.listByPipelineRun(pipelineRunId);
    return {
      pipelineRunId,
      // One image job makes every image of a run, so its status says nothing
      // until the last one. This counts the images stored so far.
      imagesDone: assets.filter((a) => a.type === 'image').length,
      stages: jobs.map((j) => ({
        stage: j.stage,
        status: j.status,
        attempts: j.attempts,
        ...(j.outputAssetId !== undefined && { outputAssetId: j.outputAssetId }),
        // When each job was queued, taken and ended, to tell how far a run is.
        createdAt: j.createdAt,
        ...(j.startedAt !== undefined && { startedAt: j.startedAt }),
        ...(j.finishedAt !== undefined && { finishedAt: j.finishedAt }),
        // Why the last attempt that failed did. A long message is cut:
        // ffmpeg and the model servers answer with pages of text.
        ...(j.lastError !== undefined && {
          lastError: {
            message: j.lastError.message.slice(0, 500),
            attemptedAt: j.lastError.attemptedAt,
          },
        }),
      })),
    };
  });

  // ---------- Reviews ----------
  app.get('/reviews', async (request) => {
    requireAuth(request);
    const { status } = request.query as { status?: string };
    const all = status === 'pending' ? await rt.persistence.reviewTasks.listPending() : await rt.persistence.reviewTasks.listPending();
    return all;
  });

  app.post('/reviews/:id/approve', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator', 'reviewer');
    const { id } = request.params as { id: string };
    const parsed = approveReviewRequest.safeParse(request.body ?? {});
    if (!parsed.success) throw new ValidationError('Invalid review approve request');
    const task = await rt.persistence.reviewTasks.findById(id);
    if (!task) throw new NotFoundError('Review task not found');
    const updated: ReviewTask = {
      ...task,
      status: 'approved',
      decisionAt: new Date().toISOString(),
      assignedTo: ctx.actorId,
      ...(parsed.data.note !== undefined && { reviewerNote: parsed.data.note }),
    };
    await rt.persistence.reviewTasks.update(updated);
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'review.decided', 'ReviewTask', task.id, { decision: 'approved' });
    return updated;
  });

  app.post('/reviews/:id/reject', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator', 'reviewer');
    const { id } = request.params as { id: string };
    const parsed = rejectReviewRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid review reject request');
    const task = await rt.persistence.reviewTasks.findById(id);
    if (!task) throw new NotFoundError('Review task not found');
    const updated: ReviewTask = {
      ...task,
      status: 'rejected',
      decisionAt: new Date().toISOString(),
      assignedTo: ctx.actorId,
      reviewerNote: parsed.data.reason,
    };
    await rt.persistence.reviewTasks.update(updated);
    const asset = await rt.persistence.assets.findById(task.assetId);
    if (asset) await rt.persistence.assets.update({ ...asset, status: 'rejected' });
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'review.decided', 'ReviewTask', task.id, {
      decision: 'rejected',
      regenerate: parsed.data.regenerate,
    });
    return updated;
  });

  // ---------- Publishing accounts + schedules ----------
  app.post('/publishing-accounts', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const body = z
      .object({
        personaId: z.string(),
        platform: z.string(),
        accountHandle: z.string(),
        credentialRef: z.string().default('manual'),
      })
      .parse(request.body);
    const persona = await rt.persistence.personas.findById(ctx.tenantId, body.personaId);
    if (!persona) throw new NotFoundError('Persona not found');
    const account: PublishingAccount = {
      id: newPrefixedId('pa'),
      tenantId: ctx.tenantId,
      personaId: persona.id,
      platform: body.platform,
      accountHandle: body.accountHandle,
      credentialRef: body.credentialRef,
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.publishingAccounts.create(account);
    reply.status(201).send(account);
  });

  app.get('/publishing-accounts', async (request) => {
    const ctx = requireAuth(request);
    const { personaId } = request.query as { personaId?: string };
    if (!personaId) throw new ValidationError('personaId required');
    const persona = await rt.persistence.personas.findById(ctx.tenantId, personaId);
    if (!persona) throw new NotFoundError('Persona not found');
    return { items: await rt.persistence.publishingAccounts.listByPersona(persona.id) };
  });

  app.post('/schedules', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = createScheduleRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid schedule request', { details: { issues: parsed.error.issues } });
    const account = await rt.persistence.publishingAccounts.findById(parsed.data.accountId);
    if (!account || account.tenantId !== ctx.tenantId) throw new NotFoundError('Account not found');
    const asset = await rt.persistence.assets.findById(parsed.data.assetId);
    if (!asset || asset.tenantId !== ctx.tenantId) throw new NotFoundError('Asset not found');
    const reviews = await rt.persistence.reviewTasks.listByAsset(asset.id);
    if (reviews.some((r) => r.status === 'pending' || r.status === 'rejected')) {
      throw new ValidationError('Asset has unresolved review tasks; cannot schedule.');
    }
    const schedule: PublishingSchedule = {
      id: newPrefixedId('sch'),
      accountId: account.id,
      assetId: asset.id,
      caption: parsed.data.caption,
      hashtags: parsed.data.hashtags,
      scheduledFor: parsed.data.scheduledFor,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.publishingSchedules.create(schedule);
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'schedule.created', 'PublishingSchedule', schedule.id, {});
    reply.status(201).send(schedule);
  });

  app.get('/schedules', async (request) => {
    const ctx = requireAuth(request);
    return rt.persistence.publishingSchedules.listByTenant(ctx.tenantId);
  });

  app.delete('/schedules/:id', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const schedule = await rt.persistence.publishingSchedules.findById(id);
    if (!schedule) throw new NotFoundError('Schedule not found');
    await rt.persistence.publishingSchedules.update({ ...schedule, status: 'cancelled' });
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'schedule.cancelled', 'PublishingSchedule', id, {});
    reply.status(204).send();
  });

  // ---------- Posts (manual publish trigger) ----------
  app.post('/posts', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = publishPostRequest.safeParse(request.body);
    if (!parsed.success) throw new ValidationError('Invalid publish request', { details: { issues: parsed.error.issues } });
    const schedule = await rt.persistence.publishingSchedules.findById(parsed.data.scheduleId);
    if (!schedule) throw new NotFoundError('Schedule not found');
    await rt.jobBus.enqueue('publishing', {
      type: 'publish.post',
      payload: { scheduleId: schedule.id },
      ...(request.correlationId !== undefined && { correlationId: request.correlationId }),
    });
    reply.status(202).send({ scheduleId: schedule.id, status: 'publishing' });
    void ctx;
  });

  app.get('/posts/:id', async (request) => {
    requireAuth(request);
    const { id } = request.params as { id: string };
    const post = await rt.persistence.publishedPosts.findById(id);
    if (!post) throw new NotFoundError('Post not found');
    return post;
  });

  // ---------- Analytics ----------
  app.post('/analytics/posts/:postId', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator', 'analyst');
    const { postId } = request.params as { postId: string };
    const post = await rt.persistence.publishedPosts.findById(postId);
    if (!post) throw new NotFoundError('Post not found');
    const body = z.object({ capturedAt: z.string().datetime().optional(), metrics: analyticsMetricsSchema }).parse(request.body);
    const capturedAt = body.capturedAt ?? new Date().toISOString();
    if (await rt.persistence.analyticsSnapshots.exists(postId, capturedAt)) {
      reply.status(200).send({ deduplicated: true });
      return;
    }
    const snapshot: AnalyticsSnapshot = {
      id: newPrefixedId('an'),
      postId,
      capturedAt,
      metrics: body.metrics,
      raw: {},
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.analyticsSnapshots.create(snapshot);
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'analytics.recorded', 'AnalyticsSnapshot', snapshot.id, {
      manual: true,
    });
    reply.status(201).send(snapshot);
  });

  app.get('/analytics/posts/:postId', async (request) => {
    requireAuth(request);
    const { postId } = request.params as { postId: string };
    return rt.persistence.analyticsSnapshots.listByPost(postId);
  });

  app.post('/analytics/refresh/:postId', async (request, reply) => {
    requireAuth(request);
    const { postId } = request.params as { postId: string };
    await rt.jobBus.enqueue('analytics', { type: 'analytics.pull', payload: { postId } });
    reply.status(202).send({ postId, queued: true });
  });

  // ---------- Optimization ----------
  app.post('/optimization/run', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator', 'analyst');
    const body = z
      .object({ personaId: z.string(), objective: z.enum(['views', 'watchTime', 'engagement']).default('views') })
      .parse(request.body);
    await rt.jobBus.enqueue('optimization', {
      type: 'optimize.run',
      payload: { tenantId: ctx.tenantId, personaId: body.personaId, objective: body.objective },
    });
    reply.status(202).send({ queued: true });
  });

  app.get('/optimization/proposals', async (request) => {
    requireAuth(request);
    const { personaId } = request.query as { personaId?: string };
    if (!personaId) throw new ValidationError('personaId required');
    return rt.persistence.optimizationProposals.listByPersona(personaId);
  });

  app.post('/optimization/proposals/:id/activate', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const proposal = await rt.persistence.optimizationProposals.findById(id);
    if (!proposal) throw new NotFoundError('Proposal not found');
    const updated = await rt.persistence.optimizationProposals.update({ ...proposal, status: 'activated' });
    await rt.pipeline.audit(ctx.tenantId, ctx.actorId, 'optimization.proposal_activated', 'OptimizationProposal', id, {});
    return updated;
  });

  // ---------- Costs + budgets ----------
  app.get('/costs/summary', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator', 'analyst');
    const { from, to } = (request.query as { from?: string; to?: string });
    const fromIso = from ?? new Date(Date.now() - 30 * 24 * 3_600_000).toISOString();
    const toIso = to ?? new Date().toISOString();
    const total = await rt.persistence.costLedger.sumByTenant(ctx.tenantId, fromIso, toIso);
    return { tenantId: ctx.tenantId, fromIso, toIso, totalUSD: total };
  });

  app.get('/costs/records', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator', 'analyst');
    return rt.persistence.costLedger.listByTenant(ctx.tenantId);
  });

  app.get('/budgets', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator', 'analyst');
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
    const spent = await rt.persistence.costLedger.sumByTenant(ctx.tenantId, monthStart, new Date().toISOString());
    return {
      tenantId: ctx.tenantId,
      caps: {
        perAssetUSD: rt.config.COST_PER_ASSET_USD_DEFAULT,
        perPersonaDailyUSD: rt.config.COST_PER_PERSONA_DAILY_USD_DEFAULT,
        tenantMonthlyUSD: rt.config.COST_TENANT_MONTHLY_USD_DEFAULT,
      },
      utilization: { tenantMonthlyUSD: spent },
    };
  });

  // ---------- Vendors ----------
  app.get('/vendors', async (request) => {
    const ctx = requireRole(request, 'admin');
    const all = await rt.persistence.vendorProviders.list(ctx.tenantId);
    const adapters = ['llm', 'image', 'voice', 'video', 'lipsync', 'subtitle', 'editing', 'publishing', 'analytics', 'storage', 'face-consistency'].map((cap) => ({
      capability: cap,
      registered: rt.registry.list(cap as never).map((a) => a.vendor),
    }));
    return { configured: all, adapters };
  });

  app.post('/vendors/:capability/:vendor/test', async (request) => {
    requireRole(request, 'admin');
    const { capability, vendor } = request.params as { capability: string; vendor: string };
    const adapter = rt.registry.get(capability as never, vendor);
    return adapter.healthCheck();
  });

  // ---------- Prompts ----------
  app.get('/prompts', async (request) => {
    const ctx = requireAuth(request);
    return rt.prompts.listTemplates(ctx.tenantId);
  });

  app.get('/prompts/:templateId/versions', async (request) => {
    requireAuth(request);
    const { templateId } = request.params as { templateId: string };
    return rt.prompts.listVersions(templateId);
  });

  app.post('/prompts/:templateId/versions', async (request, reply) => {
    requireRole(request, 'admin');
    const { templateId } = request.params as { templateId: string };
    const body = z
      .object({
        version: z.string(),
        systemPrompt: z.string().optional(),
        userTemplate: z.string(),
        variableSchema: z.record(z.string(), z.unknown()),
        outputSchema: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const created = await rt.prompts.createVersion({
      templateId,
      version: body.version,
      ...(body.systemPrompt !== undefined && { systemPrompt: body.systemPrompt }),
      userTemplate: body.userTemplate,
      variableSchema: body.variableSchema,
      ...(body.outputSchema !== undefined && { outputSchema: body.outputSchema }),
    });
    reply.status(201).send(created);
  });

  app.post('/prompts/versions/:versionId/activate', async (request) => {
    requireRole(request, 'admin');
    const { versionId } = request.params as { versionId: string };
    return rt.prompts.activate(versionId);
  });

  // ---------- Audit log ----------
  // ---------- Model calls (what was sent to each provider, and what came back) ----------
  app.get('/model-calls', async (request) => {
    const ctx = requireRole(request, 'admin');
    const query = request.query as { pipelineRunId?: string; cursor?: string; limit?: string };
    if (query.pipelineRunId) {
      const calls = await rt.persistence.modelCalls.listByPipelineRun(query.pipelineRunId);
      return { items: calls.filter((call) => call.tenantId === ctx.tenantId) };
    }
    return rt.persistence.modelCalls.listByTenant(ctx.tenantId, {
      ...(query.cursor !== undefined && { cursor: query.cursor }),
      ...(query.limit !== undefined && { limit: parseInt(query.limit, 10) }),
    });
  });

  app.get('/audit', async (request) => {
    const ctx = requireRole(request, 'admin');
    return rt.persistence.auditLog.listByTenant(ctx.tenantId);
  });
}
