import type { Capability, PersonaId, PipelineRunId, TenantId } from '../shared/index.js';

/** The prompt template and version that produced the input of a call. */
export interface PromptRef {
  templateId: string;
  version: string;
  hash: string;
}

/**
 * One call to a provider, kept for traceability: what was asked, what came
 * back, how long it took and what it cost. Binary data and very long strings
 * are replaced by their size before the call is stored.
 */
export interface ModelCall {
  id: string;
  tenantId: TenantId;
  personaId?: PersonaId;
  pipelineRunId?: PipelineRunId;
  capability: Capability;
  vendor: string;
  model?: string;
  /** The method of the adapter that was called, such as "chat". */
  method: string;
  input?: unknown;
  output?: unknown;
  telemetry?: Record<string, unknown>;
  latencyMs: number;
  error?: { name: string; message: string };
  prompt?: PromptRef;
  createdAt: string;
}
