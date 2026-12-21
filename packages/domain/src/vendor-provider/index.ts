import type { Uuid } from '@aivg/core';
import type { AuditMeta, Capability } from '../shared/index.js';

export type VendorProviderStatus = 'enabled' | 'disabled' | 'degraded';

export interface VendorProvider extends AuditMeta {
  id: Uuid;
  tenantId: Uuid | null;
  capability: Capability;
  name: string;
  config: Record<string, unknown>;
  status: VendorProviderStatus;
}

export type CredentialStatus = 'active' | 'rotated' | 'revoked';

export interface VendorCredentialReference extends AuditMeta {
  id: Uuid;
  vendorProviderId: Uuid;
  secretLocator: string;
  label: string;
  status: CredentialStatus;
}
