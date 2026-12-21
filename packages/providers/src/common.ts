import type { Capability } from '@aivg/domain';

export interface CallContext {
  tenantId: string;
  personaId?: string;
  pipelineRunId?: string;
  correlationId?: string;
}

export interface CallTelemetry {
  vendor: string;
  model: string;
  latencyMs: number;
  costUSD: number;
  inputUnits: number;
  outputUnits: number;
  unitType: 'tokens' | 'seconds' | 'frames' | 'calls' | 'characters';
}

export interface ProviderResult<T> {
  data: T;
  telemetry: CallTelemetry;
}

export interface ProviderHealth {
  healthy: boolean;
  detail?: string;
  checkedAt: string;
}

export interface ProviderCapabilities {
  capability: Capability;
  vendor: string;
  models: string[];
  supportsIdentity?: boolean;
  maxConcurrent?: number;
  notes?: string;
}

/**
 * Every adapter implements this contract regardless of capability.
 * The router wraps every call to record cost and observability.
 */
export interface Adapter {
  readonly capability: Capability;
  readonly vendor: string;
  capabilities(): ProviderCapabilities;
  healthCheck(): Promise<ProviderHealth>;
}
