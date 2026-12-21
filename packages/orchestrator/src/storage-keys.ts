import type { PersonaId, PipelineRunId, PipelineStage, TenantId } from '@aivg/domain';

/**
 * Deterministic object-storage key. Same inputs always produce the same key,
 * which lets workers be safely retried/idempotent: re-running a job overwrites
 * the same path instead of producing duplicates.
 */
export function storageKey(input: {
  tenantId: TenantId;
  personaId: PersonaId;
  pipelineRunId: PipelineRunId;
  stage: PipelineStage;
  filename: string;
}): string {
  return `tenants/${input.tenantId}/personas/${input.personaId}/${input.pipelineRunId}/${input.stage}/${input.filename}`;
}
