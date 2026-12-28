import { createHash, timingSafeEqual } from 'node:crypto';
import type { TenantId, TenantRepository } from '@aivg/domain';
import type { FastifyRequest } from 'fastify';
import type { AuthContext, Role } from './context.js';

/**
 * API key authentication.
 *
 * Every request to `/api/v1` sends `Authorization: Bearer <key>`. There are two
 * keys, both set in the environment:
 *
 *  - `API_KEY_OPERATOR` runs the daily work: personas, scripts, images, videos,
 *    reviews and costs.
 *  - `API_KEY_ADMIN` can do the same and also read the audit log, list and test
 *    providers, and change prompt versions.
 *
 * The roles come from the key, never from the request. The app serves one
 * tenant, `default`, so both keys belong to it.
 */
export interface ApiKeys {
  operator: string;
  admin: string;
  /**
   * The key of the agent of the app. It is made when the app starts, lives
   * in memory only, and gives the agent the role of an operator under its
   * own name, so the audit log tells its actions from those of a person.
   */
  agent?: string;
}

export type ApiIdentity = Pick<AuthContext, 'actorId' | 'roles'>;

const OPERATOR_ROLES: Role[] = ['operator'];
const ADMIN_ROLES: Role[] = ['admin', 'operator', 'reviewer', 'analyst'];
const DEFAULT_TENANT = 'default';
const BEARER = /^Bearer\s+(\S+)\s*$/i;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Returns the key sent in an `Authorization: Bearer <key>` header, or null. */
export function parseBearer(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const match = BEARER.exec(header.trim());
  return match?.[1] ?? null;
}

/**
 * Builds the function that turns a key into an identity. The keys are compared
 * as SHA-256 digests in constant time, and both are always checked, so the time
 * a request takes says nothing about how close a guess was.
 */
export function makeKeyResolver(keys: ApiKeys): (key: string) => ApiIdentity | null {
  const operator = digest(keys.operator);
  const admin = digest(keys.admin);
  const agent = keys.agent !== undefined ? digest(keys.agent) : undefined;
  return (key) => {
    const candidate = digest(key);
    const isOperator = timingSafeEqual(candidate, operator);
    const isAdmin = timingSafeEqual(candidate, admin);
    const isAgent = agent !== undefined && timingSafeEqual(candidate, agent);
    if (isAdmin) return { actorId: 'admin', roles: [...ADMIN_ROLES] };
    if (isOperator) return { actorId: 'operator', roles: [...OPERATOR_ROLES] };
    if (isAgent) return { actorId: 'agent', roles: [...OPERATOR_ROLES] };
    return null;
  };
}

/**
 * Sets `request.auth` when the request carries a valid key. A request without a
 * key, or with a wrong one, is left without `auth`, and `requireAuth` rejects
 * it. The health routes do not ask for a key.
 */
export function makeAuthMiddleware(
  tenants: TenantRepository,
  keys: ApiKeys,
): (request: FastifyRequest) => Promise<void> {
  const resolve = makeKeyResolver(keys);
  let tenantId: TenantId | undefined;
  return async (request) => {
    const key = parseBearer(request.headers.authorization);
    if (key === null) return;
    const identity = resolve(key);
    if (identity === null) return;
    if (tenantId === undefined) {
      const tenant = await tenants.findByName(DEFAULT_TENANT);
      if (!tenant) return;
      tenantId = tenant.id;
    }
    request.auth = { tenantId, ...identity } satisfies AuthContext;
  };
}

export function requireAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) {
    const err = new Error('Missing or invalid API key') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }
  return req.auth;
}

export function requireRole(req: FastifyRequest, ...needed: Role[]): AuthContext {
  const ctx = requireAuth(req);
  if (!ctx.roles.some((r) => needed.includes(r))) {
    const err = new Error(`Requires one of roles: ${needed.join(', ')}`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 403;
    throw err;
  }
  return ctx;
}
