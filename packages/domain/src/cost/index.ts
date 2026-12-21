import type { ErrorClass } from '@aivg/core';
import type {
  AssetId,
  AuditMeta,
  Capability,
  CostRecordId,
  PersonaId,
  PipelineRunId,
  TenantId,
} from '../shared/index.js';

export type CostUnit = 'tokens' | 'seconds' | 'frames' | 'calls' | 'characters';

export interface CostRecord extends AuditMeta {
  id: CostRecordId;
  tenantId: TenantId;
  personaId?: PersonaId;
  pipelineRunId?: PipelineRunId;
  assetId?: AssetId;
  capability: Capability;
  vendor: string;
  model: string;
  inputUnits: number;
  outputUnits: number;
  unitType: CostUnit;
  costUSD: number;
  latencyMs: number;
  errorClass?: ErrorClass;
}
