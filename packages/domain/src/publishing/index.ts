import type {
  AssetId,
  AuditMeta,
  PersonaId,
  PublishedPostId,
  PublishingAccountId,
  PublishingScheduleId,
  TenantId,
} from '../shared/index.js';

export type PublishingAccountStatus = 'active' | 'auth_expired' | 'disabled';

export interface PublishingAccount extends AuditMeta {
  id: PublishingAccountId;
  tenantId: TenantId;
  personaId: PersonaId;
  platform: string;
  accountHandle: string;
  credentialRef: string;
  status: PublishingAccountStatus;
}

export type PublishingScheduleStatus =
  | 'pending'
  | 'publishing'
  | 'published'
  | 'failed'
  | 'cancelled';

export interface PublishingSchedule extends AuditMeta {
  id: PublishingScheduleId;
  accountId: PublishingAccountId;
  assetId: AssetId;
  caption: string;
  hashtags: string[];
  scheduledFor: string;
  status: PublishingScheduleStatus;
}

export interface PublishedPost extends AuditMeta {
  id: PublishedPostId;
  scheduleId: PublishingScheduleId;
  platform: string;
  platformPostId: string;
  publishedAt: string;
  permalink: string;
}
