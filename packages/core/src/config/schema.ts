import { z } from 'zod';

const booleanFromString = z
  .union([z.boolean(), z.string()])
  .transform((value) => (typeof value === 'boolean' ? value : value === 'true'));

const numberFromString = z
  .union([z.number(), z.string()])
  .transform((value) => (typeof value === 'number' ? value : Number(value)))
  .refine((value) => Number.isFinite(value), { message: 'must be a finite number' });

const API_KEY_MIN_LENGTH = 32;
const apiKey = z
  .string({
    // Only for a key that is missing: any other problem keeps its own message.
    error: (issue) =>
      issue.input === undefined
        ? 'is not set. Run ./scripts/setup-api-keys.sh to create it'
        : undefined,
  })
  .min(
    API_KEY_MIN_LENGTH,
    `must have at least ${API_KEY_MIN_LENGTH} characters. Run ./scripts/setup-api-keys.sh to create it`,
  );

// For a number with no default. An empty value (`NAME=` in .env) counts as
// not set; without this it would be read as 0.
const optionalNumberFromString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  numberFromString.optional(),
);

const envObject = z.object({
  NODE_ENV: z.enum(['development', 'staging', 'production', 'test']).default('development'),
  SERVICE_NAME: z.enum(['api', 'worker', 'all']),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  PORT: numberFromString.optional(),
  // Address the API listens on. The default accepts connections from this
  // machine only. Inside a container it has to be 0.0.0.0, because the port
  // is published from outside the container.
  HOST: z.string().min(1).default('127.0.0.1'),
  BASE_URL: z.string().url(),
  ALLOWED_ORIGINS: z.string().optional(),

  // Keys that requests to /api/v1 send as `Authorization: Bearer <key>`.
  // The operator key runs the daily work. The admin key can also read the
  // audit log, test providers and change prompt versions.
  API_KEY_OPERATOR: apiKey,
  API_KEY_ADMIN: apiKey,

  // Optional — when unset, the suite falls back to in-memory persistence
  // (state lost on restart). Set this to a postgres:// URL to switch the
  // MVP repos (tenants, personas, identities, voice profiles, assets) to
  // Postgres. Other repos remain in-memory until ported.
  DATABASE_URL: z.string().optional(),
  DATABASE_POOL_MAX: numberFromString.default(10),
  DATABASE_SSL: booleanFromString.default(false),
  // Bring the database to the schema of the code when the app starts.
  DATABASE_AUTO_MIGRATE: booleanFromString.default(true),

  REDIS_URL: z.string().min(1),
  QUEUE_PREFIX: z.string().default('aivg'),
  QUEUE_DEFAULT_ATTEMPTS: numberFromString.default(5),
  // The only queue there is today lives in the memory of one process, so the
  // API and the workers run together. `redis` is the name kept for a shared
  // queue; choosing it is refused below until one exists.
  QUEUE_BACKEND: z.enum(['in-memory', 'redis']).default('in-memory'),

  STORAGE_ENDPOINT: z.string().url(),
  STORAGE_REGION: z.string().min(1),
  STORAGE_BUCKET: z.string().min(1),
  STORAGE_ACCESS_KEY_ID: z.string().min(1),
  STORAGE_SECRET_ACCESS_KEY: z.string().min(1),
  STORAGE_SIGNED_URL_TTL_SEC: numberFromString.default(900),

  SECRETS_BACKEND: z.enum(['aws_sm', 'gcp_sm', 'vault', 'env']).default('env'),
  SECRETS_PREFIX: z.string().default(''),

  LLM_DEFAULT_VENDOR: z.string().min(1),
  IMAGE_DEFAULT_VENDOR: z.string().min(1),
  VOICE_DEFAULT_VENDOR: z.string().min(1),
  VIDEO_DEFAULT_VENDOR: z.string().min(1),
  LIPSYNC_DEFAULT_VENDOR: z.string().min(1),
  SUBTITLE_DEFAULT_VENDOR: z.string().min(1),
  EDITING_DEFAULT_VENDOR: z.string().min(1),
  PUBLISHING_DEFAULT_VENDOR: z.string().default('manual-export'),
  ANALYTICS_DEFAULT_VENDOR: z.string().default('mock'),
  PUBLISH_DEFAULT_TIMEZONE: z.string().default('UTC'),
  ANALYTICS_PULL_INTERVAL_SCHEDULE: z.string().optional(),

  LOCAL_IMAGE_PROVIDER_ENABLED: booleanFromString.default(false),
  COMFYUI_BASE_URL: z.string().url().optional(),
  COMFYUI_MODEL: z.string().optional(),
  COMFYUI_PROFILE: z.enum(['turbo', 'sdxl', 'premium']).default('sdxl'),
  // Each one replaces the value of the profile when it is set. Use them for
  // the sampling settings that the author of a model recommends.
  COMFYUI_STEPS: optionalNumberFromString,
  COMFYUI_CFG: optionalNumberFromString,
  COMFYUI_SAMPLER: z.string().optional(),
  COMFYUI_SCHEDULER: z.string().optional(),
  COMFYUI_NEGATIVE_PROMPT: z.string().optional(),
  COMFYUI_REFINER_MODEL: z.string().optional(),
  COMFYUI_REFINER_RATIO: numberFromString.default(0.2),
  COMFYUI_LORA: z.string().optional(),
  COMFYUI_LORA_STRENGTH: numberFromString.default(0.8),
  COMFYUI_IPADAPTER_MODEL: z.string().optional(),
  COMFYUI_CLIP_VISION_MODEL: z.string().optional(),
  COMFYUI_IPADAPTER_WEIGHT: numberFromString.default(0.7),
  COMFYUI_INSTANTID_MODEL: z.string().optional(),
  COMFYUI_INSTANTID_CONTROLNET: z.string().optional(),
  COMFYUI_INSTANTID_WEIGHT: numberFromString.default(0.8),
  COMFYUI_INSTANTID_CN_STRENGTH: numberFromString.default(0.65),
  COMFYUI_INSTANTID_END_AT: numberFromString.default(1.0),
  COMFYUI_FACEDETAILER_ENABLED: booleanFromString.default(false),
  COMFYUI_FACEDETAILER_BBOX_MODEL: z.string().default('bbox/face_yolov8m.pt'),
  COMFYUI_FACEDETAILER_SAM_MODEL: z.string().default('sam_vit_b_01ec64.pth'),
  COMFYUI_FACEDETAILER_DENOISE: numberFromString.default(0.5),
  COMFYUI_FACEDETAILER_WILDCARD: z.string().optional(),
  // --- XTTS-v2 (local voice provider) ---
  LOCAL_VOICE_PROVIDER_ENABLED: booleanFromString.default(false),
  XTTS_BASE_URL: z.string().optional(),
  XTTS_DEFAULT_LANGUAGE: z.string().default('en'),
  XTTS_TIMEOUT_MS: numberFromString.default(60_000),
  XTTS_SPEAKERS_DIR: z.string().optional(),
  /**
   * Hard cap on chars per XTTS call. XTTS-v2 hallucinates white noise
   * above ~250 chars; we sentence-split below this and stitch with ffmpeg.
   * 220 is safe across all 17 supported languages.
   */
  XTTS_MAX_CHARS_PER_CHUNK: numberFromString.default(220),
  /**
   * Silence inserted between chunks during stitching, in ms. Avoids
   * audible splices between TTS sentences.
   */
  XTTS_CHUNK_SILENCE_MS: numberFromString.default(80),
  // --- Ollama (local LLM provider) ---
  LOCAL_LLM_PROVIDER_ENABLED: booleanFromString.default(false),
  OLLAMA_BASE_URL: z.string().optional(),
  OLLAMA_MODEL: z.string().default('llama3.2:3b'),
  OLLAMA_TIMEOUT_MS: numberFromString.default(120_000),

  // --- Claude API (hosted LLM provider; optional, and each call costs money) ---
  // Off by default. When on, it is used only where it is named: as
  // LLM_DEFAULT_VENDOR=anthropic or as the model of the agent. It is never a
  // silent fallback for a local model.
  ANTHROPIC_LLM_PROVIDER_ENABLED: booleanFromString.default(false),
  // Optional: without it the SDK looks for ANTHROPIC_AUTH_TOKEN or a profile
  // from `ant auth login`.
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-haiku-5-5'),
  ANTHROPIC_MAX_TOKENS: numberFromString.default(16_000),
  ANTHROPIC_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  ANTHROPIC_TIMEOUT_MS: numberFromString.default(600_000),

  // --- Agent (a model that works on a goal by calling the tools of the app) ---
  // Which provider answers. Not set: the default language model and its
  // fallbacks. Set, for example to `anthropic`: only that one.
  AGENT_LLM_VENDOR: z.string().optional(),
  // The model, when the provider should not use its default.
  AGENT_MODEL: z.string().optional(),
  // How much the agent may do: create, review or publish.
  AGENT_LEVEL: z.enum(['create', 'review', 'publish']).default('create'),
  // The limits of one run. A request can lower them, never raise them.
  AGENT_MAX_STEPS: numberFromString.default(30),
  AGENT_MAX_COST_USD: numberFromString.default(0.5),
  AGENT_MAX_DURATION_SEC: numberFromString.default(1800),
  // The longest the agent waits for a job in one tool call.
  AGENT_MAX_WAIT_SEC: numberFromString.default(600),
  // A folder of voice recordings the agent may clone a voice from.
  AGENT_VOICE_SAMPLES_DIR: z.string().optional(),
  // --- Wav2Lip (local lipsync provider) ---
  // When enabled, the render-job pipeline enqueues a `lipsync-render`
  // stage between image+voice and composite. The adapter is gated by
  // both the boolean flag AND a non-empty WAV2LIP_BASE_URL so a
  // half-configured .env can't accidentally take the chain off mock.
  LOCAL_LIPSYNC_PROVIDER_ENABLED: booleanFromString.default(false),
  WAV2LIP_BASE_URL: z.string().optional(),
  // Host-side path to the bind-mounted output dir of the container
  // (default `<repo>/infra/lipsync/output`). The container writes
  // `/app/output/<job_id>/result.mp4` which lands here, and the
  // adapter reads the file by path instead of streaming the binary.
  WAV2LIP_OUTPUT_DIR: z.string().optional(),
  WAV2LIP_TIMEOUT_MS: numberFromString.default(600_000),
  COMFYUI_HIRESFIX_ENABLED: booleanFromString.default(false),
  COMFYUI_HIRESFIX_SCALE: numberFromString.default(1.5),
  COMFYUI_HIRESFIX_DENOISE: numberFromString.default(0.4),
  COMFYUI_TIMEOUT_MS: numberFromString.default(300_000),
  // Initial delay before the composite stage runs after a render-job is
  // enqueued. With real providers (SDXL image ~90-180 s), the worker
  // throws Transient on the first attempt and retries with backoff
  // (heavyRetry: up to 6 attempts ≈ 30 min total). With mock providers
  // (~ms), 2 s is plenty.
  COMPOSITE_INITIAL_DELAY_MS: numberFromString.default(30_000),
  LOCAL_ASSET_STORAGE_PATH: z.string().optional(),
  FFMPEG_PATH: z.string().optional(),
  /**
   * Video encoder for the composite step.
   *  - 'auto'       (default): probe at boot, prefer h264_nvenc, then h264_qsv, then libx264.
   *  - 'h264_nvenc': force NVIDIA GPU encoder (5-10× faster, needs NVIDIA + nvenc-enabled ffmpeg).
   *  - 'h264_qsv':   Intel QuickSync.
   *  - 'libx264':    pure CPU (always available, slowest).
   */
  FFMPEG_VIDEO_CODEC: z.string().default('auto'),
  /**
   * Encoder preset. Codec-dependent. Leave blank to use a fast default per codec
   * (NVENC: p4, libx264: fast). Override with e.g. p1 (NVENC, fastest) or
   * ultrafast (libx264, fastest, ~3× faster than 'fast' but bigger files).
   */
  FFMPEG_PRESET: z.string().optional(),
  /** ffmpeg -threads value (0 = auto). */
  FFMPEG_THREADS: numberFromString.default(0),
  /** Quality target. Lower = better. 18-28 typical. Default 23 = visually lossless for YouTube. */
  FFMPEG_QUALITY: numberFromString.default(23),
  MANUAL_EXPORT_DIR: z.string().optional(),
  IDENTITY_SCORE_THRESHOLD: numberFromString.default(0.65),
  // --- Music (background track library) ---
  MUSIC_DEFAULT_VENDOR: z.string().default('mock'),
  MUSIC_LIBRARY_DIR: z.string().optional(),
  // --- Voice post-process ---
  // When true, the voice worker runs `loudnorm + acompressor + EQ`
  // through ffmpeg after XTTS produces the raw wav. Adds ~1 s per clip
  // and gives broadcast-standard loudness (-16 LUFS).
  VOICE_POSTPROCESS_ENABLED: booleanFromString.default(false),
  // --- Whisper STT (for tiktok-style captions) ---
  LOCAL_WHISPER_PROVIDER_ENABLED: booleanFromString.default(false),
  WHISPER_BASE_URL: z.string().optional(),
  WHISPER_TIMEOUT_MS: numberFromString.default(600_000),

  WEBHOOK_INBOUND_SECRET: z.string().min(1),
  WEBHOOK_OUTBOUND_SIGNING_KEY: z.string().optional(),

  COST_PER_ASSET_USD_DEFAULT: numberFromString,
  COST_PER_PERSONA_DAILY_USD_DEFAULT: numberFromString,
  COST_TENANT_MONTHLY_USD_DEFAULT: numberFromString,
  RATE_LIMIT_DEFAULT_RPS: numberFromString.default(10),
  VENDOR_DEFAULT_CONCURRENCY: numberFromString.default(4),
  CIRCUIT_BREAKER_ERROR_RATE_PCT: numberFromString.default(25),
  CIRCUIT_BREAKER_COOLDOWN_SEC: numberFromString.default(120),

  FEATURE_OPTIMIZATION_AUTO_APPLY: booleanFromString.default(false),
  FEATURE_VOICE_CLONING: booleanFromString.default(false),
  FEATURE_MULTI_TENANT_POOLED: booleanFromString.default(true),
});

export const envSchema = envObject.superRefine((env, ctx) => {
  if (env.API_KEY_OPERATOR === env.API_KEY_ADMIN) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['API_KEY_ADMIN'],
      message: 'must be different from API_KEY_OPERATOR',
    });
  }
  if (env.QUEUE_BACKEND === 'redis') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['QUEUE_BACKEND'],
      message:
        'redis is not available yet: the job queue runs in memory. Set QUEUE_BACKEND=in-memory, and run the API and the workers in one process with "npm run dev:all"',
    });
  }
});

export type AppConfig = z.infer<typeof envSchema>;
