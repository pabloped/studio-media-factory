import type { Tenant, TenantRepository } from '@aivg/domain';
import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  makeAuthMiddleware,
  makeKeyResolver,
  parseBearer,
  requireAuth,
  requireRole,
} from './middleware.js';

const KEYS = {
  operator: 'test-operator-key-0000000000000000000001',
  admin: 'test-admin-key-00000000000000000000000002',
};

function request(authorization?: string): FastifyRequest {
  return {
    headers: authorization === undefined ? {} : { authorization },
  } as unknown as FastifyRequest;
}

function tenantsWith(name: string | null): { repo: TenantRepository; lookups: () => number } {
  let lookups = 0;
  const repo = {
    findByName: async (wanted: string) => {
      lookups += 1;
      return wanted === name ? ({ id: 't_test', name } as unknown as Tenant) : null;
    },
  } as unknown as TenantRepository;
  return { repo, lookups: () => lookups };
}

describe('parseBearer', () => {
  it('returns the key of a bearer header', () => {
    expect(parseBearer('Bearer abc123')).toBe('abc123');
  });

  it('accepts any letter case in the scheme and extra spaces', () => {
    expect(parseBearer('bearer abc123')).toBe('abc123');
    expect(parseBearer('BEARER   abc123  ')).toBe('abc123');
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['the scheme alone', 'Bearer'],
    ['the scheme and spaces', 'Bearer   '],
    ['another scheme', 'Basic abc123'],
    ['a key without a scheme', 'abc123'],
    ['two values', 'Bearer abc 123'],
    ['a repeated header', ['Bearer abc123', 'Bearer abc123']],
  ])('returns null for %s', (_name, header) => {
    expect(parseBearer(header)).toBeNull();
  });
});

describe('makeKeyResolver', () => {
  const resolve = makeKeyResolver(KEYS);

  it('gives the operator key the operator role only', () => {
    expect(resolve(KEYS.operator)).toEqual({ actorId: 'operator', roles: ['operator'] });
  });

  it('gives the admin key every role', () => {
    const identity = resolve(KEYS.admin);
    expect(identity?.actorId).toBe('admin');
    expect(identity?.roles).toEqual(
      expect.arrayContaining(['admin', 'operator', 'reviewer', 'analyst']),
    );
  });

  it.each([
    ['an unknown key', 'not-a-key'],
    ['an empty key', ''],
    ['the start of a key', KEYS.operator.slice(0, -1)],
    ['a key with one more character', `${KEYS.operator}0`],
    ['a key in another letter case', KEYS.operator.toUpperCase()],
    ['the two keys joined', `${KEYS.operator}${KEYS.admin}`],
    ['a role list in place of a key', 'default:admin,operator'],
  ])('rejects %s', (_name, key) => {
    expect(resolve(key)).toBeNull();
  });

  it('returns a new role list on each call', () => {
    const first = resolve(KEYS.operator);
    first?.roles.push('admin');
    expect(resolve(KEYS.operator)?.roles).toEqual(['operator']);
  });
});

describe('makeAuthMiddleware', () => {
  it('sets the identity of a valid key, in the default tenant', async () => {
    const { repo } = tenantsWith('default');
    const req = request(`Bearer ${KEYS.operator}`);
    await makeAuthMiddleware(repo, KEYS)(req);
    expect(req.auth).toEqual({ tenantId: 't_test', actorId: 'operator', roles: ['operator'] });
  });

  it.each([
    ['no header', undefined],
    ['a wrong key', 'Bearer wrong'],
    ['a role list in place of a key', 'Bearer default:admin,operator'],
    ['the key without a scheme', KEYS.admin],
  ])('leaves the request without an identity for %s', async (_name, header) => {
    const { repo, lookups } = tenantsWith('default');
    const req = request(header);
    await makeAuthMiddleware(repo, KEYS)(req);
    expect(req.auth).toBeUndefined();
    expect(lookups()).toBe(0);
  });

  it('leaves the request without an identity when the default tenant is missing', async () => {
    const { repo } = tenantsWith(null);
    const req = request(`Bearer ${KEYS.admin}`);
    await makeAuthMiddleware(repo, KEYS)(req);
    expect(req.auth).toBeUndefined();
  });

  it('looks the tenant up once and reuses it', async () => {
    const { repo, lookups } = tenantsWith('default');
    const middleware = makeAuthMiddleware(repo, KEYS);
    await middleware(request(`Bearer ${KEYS.operator}`));
    await middleware(request(`Bearer ${KEYS.admin}`));
    expect(lookups()).toBe(1);
  });
});

describe('requireAuth and requireRole', () => {
  const operator = {
    auth: { tenantId: 't_test', actorId: 'operator', roles: ['operator'] },
  } as unknown as FastifyRequest;

  it('requireAuth answers 401 without an identity', () => {
    expect(() => requireAuth(request())).toThrowError(expect.objectContaining({ statusCode: 401 }));
  });

  it('requireAuth returns the identity', () => {
    expect(requireAuth(operator).actorId).toBe('operator');
  });

  it('requireRole answers 401 without an identity', () => {
    expect(() => requireRole(request(), 'admin')).toThrowError(
      expect.objectContaining({ statusCode: 401 }),
    );
  });

  it('requireRole answers 403 when the role is missing', () => {
    expect(() => requireRole(operator, 'admin')).toThrowError(
      expect.objectContaining({ statusCode: 403 }),
    );
  });

  it('requireRole accepts any one of the roles asked for', () => {
    expect(requireRole(operator, 'admin', 'operator').actorId).toBe('operator');
  });
});
