import type { Uuid } from '@aivg/core';

export type TenantId = Uuid;
export type PersonaId = Uuid;
export type PersonaVersionId = Uuid;
export type ContentIdeaId = Uuid;
export type ScriptId = Uuid;
export type AssetId = Uuid;
export type RenderJobId = Uuid;
export type PipelineRunId = Uuid;
export type ReviewTaskId = Uuid;
export type PublishingAccountId = Uuid;
export type PublishingScheduleId = Uuid;
export type PublishedPostId = Uuid;
export type AnalyticsSnapshotId = Uuid;
export type CostRecordId = Uuid;
export type VendorProviderId = Uuid;

export type Capability =
  | 'llm'
  | 'image'
  | 'voice'
  | 'video'
  | 'lipsync'
  | 'subtitle'
  | 'editing'
  | 'publishing'
  | 'analytics'
  | 'face-consistency'
  | 'storage'
  | 'music';

export type PipelineStage =
  | 'idea'
  | 'script'
  | 'image'
  | 'identity'
  | 'voice'
  | 'video'
  | 'lipsync'
  | 'subtitle'
  | 'composite'
  | 'review'
  | 'publishing'
  | 'analytics'
  | 'optimization';

export type AssetType = 'image' | 'audio' | 'video' | 'subtitle' | 'composite';

export type AspectRatio = '9:16' | '1:1' | '16:9' | '4:5' | '2:3';

export interface AuditMeta {
  createdAt: string;
  updatedAt?: string;
}
