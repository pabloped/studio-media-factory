import type { AspectRatio, ReferenceRole } from '@aivg/domain';
import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface IdentityRef {
  personaId: string;
  visualIdentityId: string;
  /**
   * Reference image bytes the provider should condition on. The adapter
   * decides what to do with them (e.g. IPAdapter / InstantID workflow).
   * If empty, the adapter falls back to text-only generation and logs a
   * warning. Pass at least one image for actual identity locking.
   */
  referenceImages?: Buffer[];
  /**
   * Parallel array to `referenceImages` — per-reference role. Adapters that
   * stack multiple identity techniques (InstantID for face + IPAdapter for
   * body) use this to route each reference to the right place. Missing or
   * shorter array: missing entries default to `'any'`.
   */
  referenceRoles?: ReferenceRole[];
}

export interface ImageGenerationInput {
  prompt: string;
  negativePrompt?: string;
  aspect: AspectRatio;
  count: number;
  seed?: number;
  modelHint?: string;
  /** When true, the adapter SHOULD apply its quality-refinement pass
   *  (for ComfyUI: hi-res fix at 1.5×, denoise 0.4 — picks up the
   *  COMFYUI_HIRESFIX_* env vars). Adds ~50% generation time but
   *  cleans up SDXL artifacts (jittery edges, soft text). Adapters
   *  that don't support refinement may ignore this flag. */
  refine?: boolean;
  context: CallContext;
}

export interface ImageArtifact {
  storagePath: string;
  width: number;
  height: number;
  seed?: number;
  model: string;
}

export interface ImageGenerationOutput {
  images: ImageArtifact[];
}

export interface ImageProvider extends Adapter {
  readonly capability: 'image';
  generateImage(input: ImageGenerationInput): Promise<ProviderResult<ImageGenerationOutput>>;
  generateImageWithIdentity(
    input: ImageGenerationInput,
    identity: IdentityRef,
  ): Promise<ProviderResult<ImageGenerationOutput>>;
}
