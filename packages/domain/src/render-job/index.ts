import type { ErrorClass } from '@aivg/core';
import type {
  AssetId,
  AuditMeta,
  PipelineRunId,
  PipelineStage,
  RenderJobId,
} from '../shared/index.js';

export type RenderJobStatus =
  | 'queued'
  | 'running'
  | 'retrying'
  | 'succeeded'
  | 'failed'
  | 'dead_letter'
  | 'cancelled';

export interface RenderJobError {
  message: string;
  class: ErrorClass;
  attemptedAt: string;
}

export interface RenderJob extends AuditMeta {
  id: RenderJobId;
  pipelineRunId: PipelineRunId;
  stage: PipelineStage;
  status: RenderJobStatus;
  inputJson: Record<string, unknown>;
  outputAssetId?: AssetId;
  vendor?: string;
  model?: string;
  attempts: number;
  lastError?: RenderJobError;
  startedAt?: string;
  finishedAt?: string;
}
