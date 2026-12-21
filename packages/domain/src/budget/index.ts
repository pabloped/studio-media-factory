import type { Uuid } from '@aivg/core';
import type { AuditMeta } from '../shared/index.js';

export interface BudgetUtilization extends AuditMeta {
  tenantId: Uuid;
  personaId?: Uuid;
  scope: 'asset' | 'persona-daily' | 'tenant-monthly';
  capUSD: number;
  spentUSD: number;
  windowFromIso: string;
  windowToIso: string;
}

export interface BudgetGuardDecision {
  allowed: boolean;
  reason?: string;
  scope?: 'asset' | 'persona-daily' | 'tenant-monthly';
  utilization?: BudgetUtilization;
}
