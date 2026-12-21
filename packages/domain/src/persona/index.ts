import type { AssetId, AuditMeta, PersonaId, PersonaVersionId, TenantId } from '../shared/index.js';

export type PersonaStatus = 'draft' | 'active' | 'paused' | 'retired';
export type ReviewMode = 'auto' | 'auto-if-confident' | 'manual' | 'block';

export interface ReviewPolicy {
  image?: ReviewMode;
  video?: ReviewMode;
  voice?: ReviewMode;
  script?: ReviewMode;
  composite?: ReviewMode;
  publishing?: ReviewMode;
}

export interface VendorPolicy {
  llm?: { tier?: 'draft' | 'standard' | 'premium'; preferred?: string[] };
  image?: { tier?: 'draft' | 'standard' | 'premium'; preferred?: string[] };
  voice?: { tier?: 'draft' | 'standard' | 'premium'; preferred?: string[] };
  video?: { tier?: 'draft' | 'standard' | 'premium'; preferred?: string[] };
}

export interface Persona extends AuditMeta {
  id: PersonaId;
  tenantId: TenantId;
  handle: string;
  displayName: string;
  niche: string[];
  status: PersonaStatus;
  activeVersionId: PersonaVersionId | null;
  reviewPolicy: ReviewPolicy;
  vendorPolicy: VendorPolicy;
  fictionalDisclosure?: string;
}

/**
 * What an individual reference image is meant to lock in the generated
 * output. The provider routes each reference to the right tool:
 *  - `face` → InstantID (identity adapter + face-landmark ControlNet)
 *  - `body` → IPAdapter (body/clothing/style transfer)
 *  - `any`  → eligible for either (legacy default for ungated refs)
 *
 * Mixing wrong: a tight portrait tagged `body` would push IPAdapter to
 * generate close-up faces. A full-body shot tagged `face` would give
 * InstantID weak landmarks (face is small in the frame).
 */
export type ReferenceRole = 'face' | 'body' | 'any';

export interface VisualIdentity {
  id: string;
  personaId: PersonaId;
  referenceAssetIds: AssetId[];
  /**
   * Per-reference role tag, parallel array to `referenceAssetIds`. When
   * absent or shorter, missing entries default to `'any'` (back-compat:
   * pre-roles identities behave as before — both InstantID and IPAdapter
   * see all refs).
   */
  referenceRoles?: ReferenceRole[];
  descriptors: Record<string, unknown>;
}

export interface VoiceProfile {
  id: string;
  personaId: PersonaId;
  vendor: string;
  vendorVoiceId: string;
  settings: {
    speed?: number;
    pitch?: number;
    style?: string;
    /** Default ISO language code for synthesis (e.g. 'en', 'es', 'pt').
     *  Adapters use this when the synth call doesn't specify language. */
    language?: string;
  };
}

export interface PersonaVersion extends AuditMeta {
  id: PersonaVersionId;
  personaId: PersonaId;
  version: number;
  visualIdentityId: string;
  voiceProfileId: string;
  toneSpec: Record<string, unknown>;
  promptDefaults: Record<string, unknown>;
}
