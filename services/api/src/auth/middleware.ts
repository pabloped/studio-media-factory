import type { Tenant, TenantRepository } from '@aivg/domain';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthContext, Role } from './context.js';

const HEADER = 'authorization';
const TOKEN_PREFIX = 'Bearer ';

/**
 * Phase 2 bearer-token authentication. The token format is intentionally
 * trivial — `Bearer <tenantHandle>:<role1,role2>` — so the dev demo can wire
 * any tenant/role combination from curl. A real deployment swaps this for a
 * proper JWT verifier hooked into the secret manager. The auth context is
 * attached to the request object via the FastifyRequest declaration in
 * `./context.ts`, and routes consult it through `requireAuth` and `requireRole`.
 */
export function makeAuthMiddleware(tenants: TenantRepository): (req: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return async (request, reply) => {
    const header = request.headers[HEADER];
    if (typeof header !== 'string' || !header.startsWith(TOKEN_PREFIX)) {
      return; // Routes that require auth will reject; healthz/readyz do not.
    }
    const token = header.slice(TOKEN_PREFIX.length).trim();
    const [handle, rolesPart] = token.split(':');
    if (!handle) return;
    let tenant: Tenant | null = await tenants.findByName(handle);
    if (!tenant) tenant = await tenants.findByName('default');
    if (!tenant) return;
    const roles = ((rolesPart ?? 'admin,operator,reviewer,analyst').split(',').filter(Boolean) as Role[]);
    request.auth = {
      tenantId: tenant.id,
      actorId: handle,
      roles,
    } satisfies AuthContext;
    void reply;
  };
}

export function requireAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) {
    const err = new Error('Unauthorized') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }
  return req.auth;
}

export function requireRole(req: FastifyRequest, ...needed: Role[]): AuthContext {
  const ctx = requireAuth(req);
  if (!ctx.roles.some((r) => needed.includes(r))) {
    const err = new Error(`Requires one of roles: ${needed.join(', ')}`) as Error & { statusCode?: number };
    err.statusCode = 403;
    throw err;
  }
  return ctx;
}
