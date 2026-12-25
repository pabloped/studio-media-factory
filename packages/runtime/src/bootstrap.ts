import { newPrefixedId, type AppConfig, type Logger } from '@aivg/core';
import { Pipeline } from '@aivg/orchestrator';
import {
  createInMemoryPersistence,
  createPostgresPersistence,
  openConnection,
  type PersistenceBundle,
} from '@aivg/persistence';
import { PromptRegistry, seedDefaultPrompts } from '@aivg/prompts';
import {
  AnthropicLLMProvider,
  CapabilityRegistry,
  FfmpegEditingProvider,
  InMemoryStorageProvider,
  LocalComfyImageProvider,
  LocalFfmpegSubtitleProvider,
  LocalMusicLibraryProvider,
  LocalStorageProvider,
  LocalOllamaProvider,
  LocalWav2LipLipsyncProvider,
  LocalWhisperSubtitleProvider,
  LocalXTTSVoiceProvider,
  ManualExportPublishingProvider,
  MockAnalyticsProvider,
  MockEditingProvider,
  MockFaceConsistencyProvider,
  MockImageProvider,
  MockLLMProvider,
  MockLipsyncProvider,
  MockMusicProvider,
  MockPublishingProvider,
  MockSubtitleProvider,
  MockVideoProvider,
  MockVoiceProvider,
  type StorageProvider,
} from '@aivg/providers';
import { InMemoryJobBus } from '@aivg/queue';
import {
  BudgetGuard,
  CircuitBreakerRegistry,
  Router,
} from '@aivg/routing';
import { explainDatabaseError } from './database-error.js';
import type { Runtime } from './runtime.js';

export interface BootstrapOptions {
  config: AppConfig;
  logger: Logger;
}

/**
 * Build a fully wired runtime: persistence, prompts, providers, routing,
 * orchestration. Both the API and worker entrypoints call this with the same
 * config so they observe the same composition rules — which means the
 * combined `service=all` mode and the split deployment behave identically.
 */
export async function bootstrapRuntime(options: BootstrapOptions): Promise<Runtime> {
  const { config, logger } = options;
  const persistence = openPersistence(config, logger);
  // This is the first query, so it is where a stopped Postgres shows up.
  try {
    await seedDefaultTenant(persistence, logger);
  } catch (error: unknown) {
    throw explainDatabaseError(error, config.DATABASE_URL);
  }
  await seedDefaultPrompts(persistence.promptTemplates, persistence.promptVersions);

  const registry = new CapabilityRegistry();
  registerProviders(registry, config, logger);
  configureRouting(registry, config);

  const breaker = new CircuitBreakerRegistry({
    errorRatePct: config.CIRCUIT_BREAKER_ERROR_RATE_PCT,
    cooldownMs: config.CIRCUIT_BREAKER_COOLDOWN_SEC * 1000,
    windowSize: 20,
  });
  const budget = new BudgetGuard(persistence.costLedger, {
    perAssetUSD: config.COST_PER_ASSET_USD_DEFAULT,
    perPersonaDailyUSD: config.COST_PER_PERSONA_DAILY_USD_DEFAULT,
    tenantMonthlyUSD: config.COST_TENANT_MONTHLY_USD_DEFAULT,
  });
  const router = new Router(registry, persistence.costLedger, logger, breaker, budget);

  const jobBus = new InMemoryJobBus(logger);
  const pipeline = new Pipeline({
    jobBus,
    renderJobs: persistence.renderJobs,
    reviewTasks: persistence.reviewTasks,
    audit: persistence.auditLog,
    logger,
  });

  const prompts = new PromptRegistry(persistence.promptTemplates, persistence.promptVersions);

  return {
    config,
    logger,
    persistence,
    prompts,
    registry,
    router,
    budget,
    breaker,
    jobBus,
    pipeline,
  };
}

/**
 * Pick the persistence backend based on config:
 *  - `DATABASE_URL` set → Postgres (5 MVP repos backed by Postgres,
 *    other 18 fall back to in-memory until they're ported).
 *  - Unset → fully in-memory (current legacy default; everything is
 *    lost on restart).
 *
 * The hybrid mode is intentional: porting all 23 entity types to
 * Postgres in one go would be a multi-day refactor for negligible
 * value when only ~5 of them currently need to survive restarts. Each
 * entity gets ported when the pipeline reaches a point where its
 * data must persist.
 */
function openPersistence(config: AppConfig, logger: Logger): PersistenceBundle {
  if (config.DATABASE_URL) {
    logger.info({ poolMax: config.DATABASE_POOL_MAX }, 'persistence: Postgres (MVP slice)');
    const db = openConnection({
      databaseUrl: config.DATABASE_URL,
      poolMax: config.DATABASE_POOL_MAX,
    });
    return createPostgresPersistence(db);
  }
  logger.warn(
    'persistence: in-memory only (DATABASE_URL unset) — state is lost on restart',
  );
  return createInMemoryPersistence();
}

async function seedDefaultTenant(
  persistence: PersistenceBundle,
  logger: Logger,
): Promise<void> {
  const existing = await persistence.tenants.findByName('default');
  if (existing) return;
  const tenant = await persistence.tenants.create({
    id: newPrefixedId('t'),
    name: 'default',
    status: 'active',
    createdAt: new Date().toISOString(),
  });
  logger.info({ tenantId: tenant.id }, 'seeded default tenant');
}

function registerProviders(
  registry: CapabilityRegistry,
  config: AppConfig,
  logger: Logger,
): void {
  registry.register(new MockLLMProvider());
  registry.register(new MockImageProvider());
  registry.register(new MockFaceConsistencyProvider());
  registry.register(new MockVoiceProvider());
  registry.register(new MockVideoProvider());
  registry.register(new MockLipsyncProvider());
  registry.register(new MockSubtitleProvider());
  registry.register(new MockEditingProvider());
  registry.register(new MockPublishingProvider());
  registry.register(new MockAnalyticsProvider());
  registry.register(new MockMusicProvider());

  // Storage: prefer local-fs when configured, else in-memory.
  const storage: StorageProvider = config.LOCAL_ASSET_STORAGE_PATH
    ? new LocalStorageProvider({ rootDir: config.LOCAL_ASSET_STORAGE_PATH })
    : new InMemoryStorageProvider();
  registry.register(storage);

  if (config.LOCAL_IMAGE_PROVIDER_ENABLED && config.COMFYUI_BASE_URL) {
    const comfyImage = new LocalComfyImageProvider({
      baseUrl: config.COMFYUI_BASE_URL,
      ...(config.COMFYUI_MODEL !== undefined && { model: config.COMFYUI_MODEL }),
      profile: config.COMFYUI_PROFILE,
      ...(config.COMFYUI_STEPS !== undefined && { steps: config.COMFYUI_STEPS }),
      ...(config.COMFYUI_CFG !== undefined && { cfg: config.COMFYUI_CFG }),
      ...(config.COMFYUI_SAMPLER !== undefined && { sampler: config.COMFYUI_SAMPLER }),
      ...(config.COMFYUI_SCHEDULER !== undefined && { scheduler: config.COMFYUI_SCHEDULER }),
      ...(config.COMFYUI_NEGATIVE_PROMPT !== undefined && {
        defaultNegativePrompt: config.COMFYUI_NEGATIVE_PROMPT,
      }),
      ...(config.COMFYUI_REFINER_MODEL !== undefined && {
        refinerModel: config.COMFYUI_REFINER_MODEL,
      }),
      refinerRatio: config.COMFYUI_REFINER_RATIO,
      ...(config.COMFYUI_LORA !== undefined && { lora: config.COMFYUI_LORA }),
      loraStrength: config.COMFYUI_LORA_STRENGTH,
      ...(config.COMFYUI_IPADAPTER_MODEL !== undefined && {
        ipadapterModel: config.COMFYUI_IPADAPTER_MODEL,
      }),
      ...(config.COMFYUI_CLIP_VISION_MODEL !== undefined && {
        clipVisionModel: config.COMFYUI_CLIP_VISION_MODEL,
      }),
      ipadapterWeight: config.COMFYUI_IPADAPTER_WEIGHT,
      ...(config.COMFYUI_INSTANTID_MODEL !== undefined && {
        instantidModel: config.COMFYUI_INSTANTID_MODEL,
      }),
      ...(config.COMFYUI_INSTANTID_CONTROLNET !== undefined && {
        instantidControlNet: config.COMFYUI_INSTANTID_CONTROLNET,
      }),
      instantidWeight: config.COMFYUI_INSTANTID_WEIGHT,
      instantidCnStrength: config.COMFYUI_INSTANTID_CN_STRENGTH,
      instantidEndAt: config.COMFYUI_INSTANTID_END_AT,
      facedetailerEnabled: config.COMFYUI_FACEDETAILER_ENABLED,
      facedetailerBboxModel: config.COMFYUI_FACEDETAILER_BBOX_MODEL,
      facedetailerSamModel: config.COMFYUI_FACEDETAILER_SAM_MODEL,
      facedetailerDenoise: config.COMFYUI_FACEDETAILER_DENOISE,
      ...(config.COMFYUI_FACEDETAILER_WILDCARD !== undefined && {
        facedetailerWildcard: config.COMFYUI_FACEDETAILER_WILDCARD,
      }),
      hiresfixEnabled: config.COMFYUI_HIRESFIX_ENABLED,
      hiresfixScale: config.COMFYUI_HIRESFIX_SCALE,
      hiresfixDenoise: config.COMFYUI_HIRESFIX_DENOISE,
      timeoutMs: config.COMFYUI_TIMEOUT_MS,
      logger,
    });
    registry.register(comfyImage);
    // Shown once at startup, so a change in .env can be checked without
    // generating an image.
    logger.info(comfyImage.settingsSummary(), 'image provider: ComfyUI settings');
  }

  if (config.LOCAL_LLM_PROVIDER_ENABLED && config.OLLAMA_BASE_URL) {
    registry.register(
      new LocalOllamaProvider({
        baseUrl: config.OLLAMA_BASE_URL,
        defaultModel: config.OLLAMA_MODEL,
        timeoutMs: config.OLLAMA_TIMEOUT_MS,
        logger,
      }),
    );
  }

  // The hosted model is registered only when it is turned on, and it is not
  // part of the fallback chain: a failing local model never moves work to a
  // paid one by itself.
  if (config.ANTHROPIC_LLM_PROVIDER_ENABLED) {
    registry.register(
      new AnthropicLLMProvider({
        ...(config.ANTHROPIC_API_KEY !== undefined && { apiKey: config.ANTHROPIC_API_KEY }),
        defaultModel: config.ANTHROPIC_MODEL,
        maxTokens: config.ANTHROPIC_MAX_TOKENS,
        ...(config.ANTHROPIC_EFFORT !== undefined && { effort: config.ANTHROPIC_EFFORT }),
        timeoutMs: config.ANTHROPIC_TIMEOUT_MS,
        logger,
      }),
    );
  }

  if (config.LOCAL_LIPSYNC_PROVIDER_ENABLED && config.WAV2LIP_BASE_URL) {
    registry.register(
      new LocalWav2LipLipsyncProvider({
        baseUrl: config.WAV2LIP_BASE_URL,
        // Default to the conventional infra/lipsync/output path. If the
        // operator runs the container elsewhere they override via env.
        outputDir: config.WAV2LIP_OUTPUT_DIR ?? 'infra/lipsync/output',
        timeoutMs: config.WAV2LIP_TIMEOUT_MS,
        logger,
      }),
    );
  }

  if (config.LOCAL_VOICE_PROVIDER_ENABLED && config.XTTS_BASE_URL) {
    registry.register(
      new LocalXTTSVoiceProvider({
        baseUrl: config.XTTS_BASE_URL,
        defaultLanguage: config.XTTS_DEFAULT_LANGUAGE,
        timeoutMs: config.XTTS_TIMEOUT_MS,
        maxCharsPerChunk: config.XTTS_MAX_CHARS_PER_CHUNK,
        chunkSilenceMs: config.XTTS_CHUNK_SILENCE_MS,
        ...(config.FFMPEG_PATH !== undefined && { ffmpegBinary: config.FFMPEG_PATH }),
        ...(config.XTTS_SPEAKERS_DIR !== undefined && {
          speakersDir: config.XTTS_SPEAKERS_DIR,
        }),
        logger,
      }),
    );
  }

  if (config.MANUAL_EXPORT_DIR) {
    registry.register(
      new ManualExportPublishingProvider({ exportDir: config.MANUAL_EXPORT_DIR }),
    );
  }

  if (config.MUSIC_LIBRARY_DIR) {
    registry.register(
      new LocalMusicLibraryProvider({
        libraryDir: config.MUSIC_LIBRARY_DIR,
        logger,
      }),
    );
  }

  if (config.LOCAL_WHISPER_PROVIDER_ENABLED && config.WHISPER_BASE_URL) {
    registry.register(
      new LocalWhisperSubtitleProvider({
        baseUrl: config.WHISPER_BASE_URL,
        workingDir: config.LOCAL_ASSET_STORAGE_PATH ?? '/tmp/aivg',
        timeoutMs: config.WHISPER_TIMEOUT_MS,
        ...(config.FFMPEG_PATH !== undefined && { ffmpegBinary: config.FFMPEG_PATH }),
        logger,
      }),
    );
  }

  if (config.FFMPEG_PATH || config.LOCAL_ASSET_STORAGE_PATH) {
    registry.register(
      new FfmpegEditingProvider({
        ...(config.FFMPEG_PATH !== undefined && { binary: config.FFMPEG_PATH }),
        workingDir: config.LOCAL_ASSET_STORAGE_PATH ?? '/tmp/aivg',
        videoCodec: config.FFMPEG_VIDEO_CODEC,
        ...(config.FFMPEG_PRESET !== undefined && { preset: config.FFMPEG_PRESET }),
        threads: config.FFMPEG_THREADS,
        quality: config.FFMPEG_QUALITY,
        logger,
      }),
    );
    // Subtitle adapter rides on the same ffmpeg install — same gating
    // as editing keeps things consistent (if you have ffmpeg, you have
    // both editing and subtitle burn-in available).
    registry.register(
      new LocalFfmpegSubtitleProvider({
        ...(config.FFMPEG_PATH !== undefined && { binary: config.FFMPEG_PATH }),
        workingDir: config.LOCAL_ASSET_STORAGE_PATH ?? '/tmp/aivg',
        logger,
      }),
    );
  }
}

function configureRouting(registry: CapabilityRegistry, config: AppConfig): void {
  registry.setRouting({
    llm: {
      default: config.LLM_DEFAULT_VENDOR,
      fallback: dedupe([
        config.LOCAL_LLM_PROVIDER_ENABLED && config.OLLAMA_BASE_URL ? 'local-ollama' : null,
        'mock',
      ]),
    },
    image: {
      default: config.IMAGE_DEFAULT_VENDOR,
      // Same as voice/editing: mock-image returns a deterministic fake
      // PNG path. When ComfyUI is down, falling to mock produces a
      // 1 KB text file that downstream stages can't read as an image.
      // Better to fail the run.
      fallback: dedupe([
        config.LOCAL_IMAGE_PROVIDER_ENABLED && config.COMFYUI_BASE_URL
          ? 'local-comfy'
          : 'mock',
      ]),
    },
    voice: {
      default: config.VOICE_DEFAULT_VENDOR,
      // mock-voice returns a deterministic fake path (`mock/voice/<hash>.mp3`)
      // that doesn't exist on disk; the worker writes the literal path
      // string as bytes (~1 KB) and marks the stage 'succeeded'. Downstream
      // composite then "works" on that garbage audio. Better to fail loud
      // than silently produce broken videos — same reasoning as lipsync/subtitle.
      fallback: dedupe([
        config.LOCAL_VOICE_PROVIDER_ENABLED && config.XTTS_BASE_URL
          ? 'local-xtts'
          : 'mock',
      ]),
    },
    video: { default: config.VIDEO_DEFAULT_VENDOR, fallback: ['mock'] },
    lipsync: {
      default: config.LIPSYNC_DEFAULT_VENDOR,
      // IMPORTANT: mock-lipsync is NOT in the fallback chain when a
      // real provider is enabled. The mock returns a deterministic
      // fake path (`mock/lipsync/<hash>.mp4`) that doesn't exist on
      // disk — the worker readFile()'s it and crashes with ENOENT,
      // masking the real Wav2Lip error in the process. Better to fail
      // fast with the actual upstream error than silently fall through
      // to a "successful" mock that breaks downstream.
      fallback: dedupe([
        config.LOCAL_LIPSYNC_PROVIDER_ENABLED && config.WAV2LIP_BASE_URL
          ? 'local-wav2lip'
          : 'mock',
      ]),
    },
    subtitle: {
      default: config.SUBTITLE_DEFAULT_VENDOR,
      // Two real subtitle providers exist now:
      //  - local-ffmpeg-subtitle: cheap, script-text timing, classic
      //    captions. Default for short-form.
      //  - local-whisper-subtitle: real STT, ASS karaoke output for
      //    TikTok-style word-by-word reveal.
      // The subtitle worker explicitly routes to whichever fits the
      // script's captionStyle; both are kept in the chain so registry
      // .get() finds them by name. Mock excluded — its fake path
      // breaks downstream.
      fallback: dedupe([
        config.LOCAL_WHISPER_PROVIDER_ENABLED && config.WHISPER_BASE_URL
          ? 'local-whisper-subtitle'
          : null,
        config.FFMPEG_PATH || config.LOCAL_ASSET_STORAGE_PATH
          ? 'local-ffmpeg-subtitle'
          : 'mock',
      ]),
    },
    editing: {
      default: config.EDITING_DEFAULT_VENDOR,
      // Same reasoning as voice/lipsync/subtitle: mock-editing returns
      // a fake path that becomes a 1 KB garbage mp4. If the real ffmpeg
      // adapter fails, we want the loud failure, not silent garbage.
      fallback: dedupe([
        config.FFMPEG_PATH || config.LOCAL_ASSET_STORAGE_PATH
          ? 'local-ffmpeg'
          : 'mock',
      ]),
    },
    publishing: { default: config.PUBLISHING_DEFAULT_VENDOR, fallback: ['mock'] },
    analytics: { default: config.ANALYTICS_DEFAULT_VENDOR, fallback: ['mock'] },
    'face-consistency': { default: 'mock' },
    storage: { default: config.LOCAL_ASSET_STORAGE_PATH ? 'local-fs' : 'mock' },
    music: {
      default: config.MUSIC_DEFAULT_VENDOR,
      // mock-music returns a non-existent path; only useful for tests
      // that don't actually mix audio. Real composite path skips music
      // when the resolved vendor is 'mock'.
      fallback: dedupe([
        config.MUSIC_LIBRARY_DIR ? 'local-music-library' : 'mock',
      ]),
    },
  });
}

function dedupe(values: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (v && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}
