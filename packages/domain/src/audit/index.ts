import type { Uuid } from '@aivg/core';
import type { AuditMeta } from '../shared/index.js';

export type AuditAction =
  | 'persona.created'
  | 'persona.activated'
  | 'idea.created'
  | 'idea.approved'
  | 'idea.rejected'
  | 'script.created'
  | 'script.imported'
  | 'script.approved'
  | 'script.rejected'
  | 'asset.generated'
  | 'asset.validated'
  | 'asset.rejected'
  | 'review.created'
  | 'review.decided'
  | 'schedule.created'
  | 'schedule.cancelled'
  | 'post.published'
  | 'post.failed'
  | 'analytics.recorded'
  | 'optimization.proposal_created'
  | 'optimization.proposal_activated'
  | 'budget.warning'
  | 'budget.breached'
  | 'vendor.health_check'
  | 'review.shadow_created'
  | 'agent.run_started'
  | 'agent.run_finished'
  | 'agent.run_cancelled';

export interface AuditLogEntry extends AuditMeta {
  id: Uuid;
  tenantId: Uuid;
  actorId: Uuid | 'system';
  action: AuditAction;
  subjectType: string;
  subjectId: string;
  detail: Record<string, unknown>;
}
