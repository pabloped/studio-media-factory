import type { TenantId } from '@aivg/domain';

export type Role = 'admin' | 'operator' | 'reviewer' | 'analyst';

export interface AuthContext {
  tenantId: TenantId;
  actorId: string;
  roles: Role[];
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    correlationId?: string;
  }
}
