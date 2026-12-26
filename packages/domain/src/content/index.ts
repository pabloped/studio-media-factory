import type { AuditMeta, ContentIdeaId, PersonaId, ScriptId } from '../shared/index.js';

export type ContentIdeaStatus = 'proposed' | 'approved' | 'rejected' | 'used';

export interface ContentIdea extends AuditMeta {
  id: ContentIdeaId;
  personaId: PersonaId;
  title: string;
  summary: string;
  themes: string[];
  sourceJobId?: string;
  status: ContentIdeaStatus;
}

export type ScriptStatus = 'draft' | 'approved' | 'rejected';

/**
 * A single visual segment within a long-form script. The narrator
 * (voice worker) reads `hook + beats + cta` continuously; the image
 * worker generates one ImageAsset per Shot, and the composite worker
 * cuts between them on the boundaries given by `durationSec`.
 *
 * `dialogText` is reserved for a future per-shot dialog mode (multi-
 * character drama). For the current narrator-over-cuts MVP it stays
 * undefined and the voice worker uses the script's hook/beats/cta.
 */
export interface Shot {
  /** 0-indexed position in the timeline. */
  order: number;
  /** Visual prompt for SDXL/InstantID. Should describe scene, lighting,
   *  framing — not dialog. The pipeline prepends framing constraints
   *  ("front-facing portrait, head and shoulders…") at render time. */
  imagePrompt: string;
  /** Time the shot stays on screen, in seconds. The composite worker
   *  uses this for the ffmpeg `-t` duration of each input. */
  durationSec: number;
  /** Transition into this shot. `cut` is instantaneous (default);
   *  `fade` triggers a 0.5 s xfade with the previous shot. */
  transitionIn?: 'cut' | 'fade';
  /** Optional per-shot dialog (future multi-character mode). When
   *  unset, the narrator continues across the cut. */
  dialogText?: string;
  /** Subtle camera move applied to the still image during display.
   *  - 'static':    no motion (default).
   *  - 'zoom-in':   slow zoom toward the center, ~5% over duration.
   *  - 'zoom-out':  starts framed tight, widens out.
   *  - 'pan-left':  starts framed right, drifts left.
   *  - 'pan-right': starts framed left, drifts right.
   *  Implemented via ffmpeg `zoompan` per-clip before the concat/xfade
   *  chain. Free; no AI cost. */
  motion?: 'static' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
  /** The part of the narration the shot starts with: "hook", "beat:2" or
   *  "cta". When every shot of a script has one, each shot is shown when
   *  its part begins in the recorded narration, and `durationSec` is only
   *  an estimate. See shot-anchors.ts. */
  startsAt?: string;
}

export interface ScriptStructure {
  hook: string;
  beats: string[];
  cta: string;
  /** When present and non-empty, the script is **long-form / multi-shot**:
   *  one ImageAsset per Shot, narrator audio runs continuous across cuts,
   *  composite worker stitches a multi-input ffmpeg timeline. When
   *  absent or empty, the script is short-form / single-shot (legacy). */
  shots?: Shot[];
  /** Tag-style hint for the music provider — e.g. "calm acoustic
   *  guitar, latin", "modern electronic upbeat tech". Tokenized and
   *  matched (Jaccard) against tracks in the local music library. */
  musicMood?: string;
  /** Background-music volume relative to voice (0.0 - 1.0). The voice
   *  always plays at 1.0; this is mixed in via ffmpeg `amix` weights.
   *  Default 0.15 — quiet enough to not compete with narration. */
  musicVolume?: number;
  /** Output aspect ratio. Drives the image worker's generation size and
   *  the composite timeline dimensions. Defaults to '9:16' when absent
   *  (TikTok/Shorts vertical). Use '16:9' for YouTube long-form. */
  aspect?: '9:16' | '16:9' | '1:1';
  /** When `false`, the image worker SKIPS InstantID/IPAdapter and
   *  generates pure text-to-image. Use for tech B-roll, infographics,
   *  code screenshots — anything where the persona's face shouldn't
   *  appear. When `true` (default), the persona's reference photos
   *  drive identity in every shot. */
  useIdentity?: boolean;
  /** When true, the image worker calls the LLM (Ollama) to expand each
   *  shot's `imagePrompt` into a full SDXL-grade prompt with lighting,
   *  framing, mood, style + technical-quality tags BEFORE generation.
   *  The original prompt is preserved on the asset's `metadata.originalPrompt`.
   *  Default false (use prompts as-is, backward compat). */
  elaborateImagePrompts?: boolean;
  /** Visual style applied consistently across every shot when
   *  elaborateImagePrompts is on. Free-form text — examples:
   *    "comic book illustration, bold ink lines, dynamic shading, vibrant colors"
   *    "anime illustration, cel shading, dramatic angles"
   *    "minimalist flat vector, geometric shapes, two-color palette"
   *    "pixar 3d render, soft lighting, friendly characters"
   *    "noir cinematography, high contrast black and white, deep shadows"
   *    "isometric tech illustration, neon accents, clean lines"
   *  When empty, the LLM picks a style per-shot from defaults
   *  (photography / infographic / minimalist illustration). */
  stylePreference?: string;
  /** Caption rendering style.
   *  - 'classic':       white text + black outline at the bottom (default).
   *                     Uses script-text timing distribution. No STT.
   *                     Provider: local-ffmpeg-subtitle.
   *  - 'tiktok-yellow': word-by-word reveal, current word yellow, big
   *                     centered font. Requires whisper provider.
   *  - 'tiktok-cyan':   same but cyan accent.
   *  - 'tiktok-green':  same but green accent.
   *  - 'none':          skip the subtitle stage entirely; the composite
   *                     mp4 is the deliverable. */
  captionStyle?: 'classic' | 'tiktok-yellow' | 'tiktok-cyan' | 'tiktok-green' | 'none';
  /** When true, every generated image goes through a SECOND SDXL pass
   *  with low denoise (~0.3) to clean artifacts (jittery edges, weird
   *  detail, soft text). Roughly +50 % image-gen time per shot. Default
   *  false. The second pass uses the same prompt/negative as the first;
   *  composition is preserved. */
  refineImages?: boolean;
  /** ISO language code for narration (e.g. 'en', 'es', 'pt', 'fr').
   *  Forwarded to the voice provider so it speaks in the right tongue
   *  AND pronounces numbers/dates/abbreviations in that language. When
   *  unset, the persona's voice profile language is used (which may
   *  default to 'es' for Spanish-trained samples). Set explicitly per
   *  script when the persona's profile language doesn't match the
   *  script content (e.g. mara cloned from Spanish samples but
   *  delivering English narration). */
  language?: string;
}

export interface Script extends AuditMeta {
  id: ScriptId;
  ideaId: ContentIdeaId;
  personaId: PersonaId;
  version: number;
  structure: ScriptStructure;
  durationTargetSec: number;
  status: ScriptStatus;
}

export * from './shot-anchors.js';
