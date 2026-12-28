import { z } from 'zod';

/**
 * Format selector for script generation.
 *  - `short_form`: classic 30 s vertical-video script (hook+beats+cta).
 *  - `long_form`: multi-shot script with N visual shots — narrator reads
 *                 hook+beats+cta continuously, composite worker cuts
 *                 between images on shot boundaries. Pair with a higher
 *                 `durationTargetSec` (e.g. 180 for a 3-min episode).
 */
export const scriptFormat = z.enum(['short_form', 'long_form']);
export type ScriptFormat = z.infer<typeof scriptFormat>;

export const createScriptRequest = z
  .object({
    ideaId: z.string(),
    durationTargetSec: z.number().int().min(5).max(1800),
    variants: z.number().int().min(1).max(10).default(1),
    format: scriptFormat.default('short_form'),
    /** For `long_form` only — hint to the LLM about how many shots to
     *  produce. The LLM is allowed to deviate; the multi-shot composite
     *  trims/clamps as needed. Ignored for `short_form`. */
    shotCount: z.number().int().min(3).max(30).optional(),
    /** `false` when the persona only narrates: the images are scenes with
     *  no person in them, and the face of the persona is not used. Left
     *  out, the persona appears in the images. */
    useIdentity: z.boolean().optional(),
  })
  .strict();

export type CreateScriptRequest = z.infer<typeof createScriptRequest>;

export const createScriptResponse = z
  .object({
    jobId: z.string(),
    scriptIds: z.array(z.string()),
  })
  .strict();

export type CreateScriptResponse = z.infer<typeof createScriptResponse>;

export const shotSchema = z
  .object({
    order: z.number().int().min(0),
    imagePrompt: z.string().min(1),
    durationSec: z.number().min(0.5).max(60),
    transitionIn: z.enum(['cut', 'fade']).optional(),
    dialogText: z.string().optional(),
    motion: z
      .enum(['static', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right'])
      .optional(),
    /** The part of the narration the shot starts with: "hook", "beat:2"
     *  (the second beat) or "cta". Give it to every shot or to none. With
     *  it, a shot is shown when its part begins in the recorded narration,
     *  whatever pace the voice read at. */
    startsAt: z
      .string()
      .regex(/^(hook|cta|beat:[1-9][0-9]*)$/, 'Use "hook", "beat:1", "beat:2"… or "cta"')
      .optional(),
  })
  .strict();
export type Shot = z.infer<typeof shotSchema>;

export const aspectRatio = z.enum(['9:16', '16:9', '1:1']);
export type AspectRatio = z.infer<typeof aspectRatio>;

export const scriptStructureSchema = z
  .object({
    hook: z.string(),
    beats: z.array(z.string()),
    cta: z.string(),
    shots: z.array(shotSchema).optional(),
    musicMood: z.string().optional(),
    musicVolume: z.number().min(0).max(1).optional(),
    aspect: aspectRatio.optional(),
    useIdentity: z.boolean().optional(),
    elaborateImagePrompts: z.boolean().optional(),
    stylePreference: z.string().optional(),
    captionStyle: z
      .enum(['classic', 'tiktok-yellow', 'tiktok-cyan', 'tiktok-green', 'none'])
      .optional(),
    refineImages: z.boolean().optional(),
    /** ISO language code for narration. Overrides the persona's voice
     *  profile language. Set to 'en' when an ES-trained voice should
     *  speak English (and pronounce numbers/dates/abbreviations in
     *  English). */
    language: z.string().min(2).max(8).optional(),
  })
  .strict();

/**
 * Pre-baked script import — bypasses Ollama entirely. Operator supplies
 * the full structure (narration text + shot list + per-shot prompts).
 * Used by `scripts/run-from-spec.sh` and any external tool that wants
 * total control over what gets generated. Creates a Script row directly
 * (and a placeholder ContentIdea so the FK is satisfied), no LLM call.
 */
export const importScriptRequest = z
  .object({
    /** Persona handle (e.g. "mara", "tech-host"). Looked up server-side. */
    personaHandle: z.string().min(1),
    /** Total duration target. Image worker uses this; composite trims to audio. */
    durationTargetSec: z.number().int().min(5).max(1800),
    /** Idea metadata so the Script has a parent. Synthetic — no LLM. */
    ideaTitle: z.string().min(1),
    /** Required: one or two sentences on the idea. */
    ideaSummary: z.string().min(1),
    ideaThemes: z.array(z.string()).default([]),
    /** The full pre-baked script structure. The operator wrote every
     *  word and every imagePrompt. */
    structure: scriptStructureSchema,
  })
  .strict();
export type ImportScriptRequest = z.infer<typeof importScriptRequest>;

export const scriptResponse = z
  .object({
    id: z.string(),
    ideaId: z.string(),
    personaId: z.string(),
    version: z.number().int(),
    structure: scriptStructureSchema,
    durationTargetSec: z.number().int(),
    status: z.enum(['draft', 'approved', 'rejected']),
    createdAt: z.string(),
  })
  .strict();

export type ScriptResponse = z.infer<typeof scriptResponse>;
