import type { Uuid } from '@aivg/core';
import type { AuditMeta } from '../shared/index.js';

export type ExperimentDimension = 'hook' | 'format' | 'length' | 'schedule' | 'caption';
export type ExperimentStatus = 'draft' | 'running' | 'concluded';

export interface Experiment extends AuditMeta {
  id: Uuid;
  tenantId: Uuid;
  name: string;
  hypothesis: string;
  dimension: ExperimentDimension;
  status: ExperimentStatus;
  startedAt?: string;
  endedAt?: string;
}

export interface ExperimentVariant extends AuditMeta {
  id: Uuid;
  experimentId: Uuid;
  label: string;
  config: Record<string, unknown>;
  trafficWeight: number;
}
