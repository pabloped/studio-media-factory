import type { AuditMeta, TenantId } from '../shared/index.js';

export type TenantStatus = 'active' | 'suspended';

export interface Tenant extends AuditMeta {
  id: TenantId;
  name: string;
  status: TenantStatus;
}
