import type { Uuid } from '@aivg/core';
import type { AssetId, AuditMeta, PipelineStage, ReviewTaskId } from '../shared/index.js';

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'escalated';

export interface ReviewTask extends AuditMeta {
  id: ReviewTaskId;
  assetId: AssetId;
  stage: PipelineStage;
  status: ReviewStatus;
  assignedTo?: Uuid;
  decisionAt?: string;
  reviewerNote?: string;
}

export type ComplianceCheckType = 'disclosure' | 'likeness' | 'copyright' | 'policy' | 'safety';
export type ComplianceResult = 'pass' | 'warn' | 'fail';

export interface ComplianceCheck extends AuditMeta {
  id: Uuid;
  assetId: AssetId;
  checkType: ComplianceCheckType;
  result: ComplianceResult;
  detail: Record<string, unknown>;
}
