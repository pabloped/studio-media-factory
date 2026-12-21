import type {
  AssetId,
  AssetType,
  AuditMeta,
  PersonaId,
  PipelineRunId,
  PipelineStage,
  TenantId,
} from '../shared/index.js';

export type AssetStatus = 'pending' | 'generated' | 'validated' | 'rejected' | 'superseded';

export interface AssetSource {
  vendor: string;
  model: string;
  prompt?: string;
  seed?: string;
}

export interface Asset extends AuditMeta {
  id: AssetId;
  tenantId: TenantId;
  personaId: PersonaId;
  pipelineRunId: PipelineRunId;
  type: AssetType;
  stage: PipelineStage;
  status: AssetStatus;
  storagePath: string;
  mimeType: string;
  sha256?: string;
  sizeBytes?: number;
  source: AssetSource;
  metadata: Record<string, unknown>;
}

export interface ImageAsset extends Asset {
  type: 'image';
  width: number;
  height: number;
  identityScore?: number;
}

export interface AudioAsset extends Asset {
  type: 'audio';
  durationMs: number;
  sampleRate: number;
  transcript?: string;
}

export interface VideoAsset extends Asset {
  type: 'video';
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  hasSubtitles: boolean;
}
