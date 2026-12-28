import { createLogger, loadConfig } from '@aivg/core';
import type { Tenant, TenantRepository } from '@aivg/domain';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, registerProtectedApi, type RegisteredRoute } from './app.js';
import { makeAuthMiddleware } from './auth/middleware.js';

/**
 * Access control of the whole API, checked against the routes the app really
 * registers. A new route is covered without touching this file, and a new
 * admin-only route has to be added to ADMIN_ONLY on purpose.
 */
const OPERATOR_KEY = 'test-operator-key-0000000000000000000001';
const ADMIN_KEY = 'test-admin-key-00000000000000000000000002';

const env = {
  NODE_ENV: 'test',
  SERVICE_NAME: 'api',
  BASE_URL: 'http://localhost:3000',
  API_KEY_OPERATOR: OPERATOR_KEY,
  API_KEY_ADMIN: ADMIN_KEY,
  REDIS_URL: 'redis://localhost:6379',
  STORAGE_ENDPOINT: 'http://localhost:9000',
  STORAGE_REGION: 'us-east-1',
  STORAGE_BUCKET: 'b',
  STORAGE_ACCESS_KEY_ID: 'k',
  STORAGE_SECRET_ACCESS_KEY: 's',
  LLM_DEFAULT_VENDOR: 'mock',
  IMAGE_DEFAULT_VENDOR: 'mock',
  VOICE_DEFAULT_VENDOR: 'mock',
  VIDEO_DEFAULT_VENDOR: 'mock',
  LIPSYNC_DEFAULT_VENDOR: 'mock',
  SUBTITLE_DEFAULT_VENDOR: 'mock',
  EDITING_DEFAULT_VENDOR: 'mock',
  WEBHOOK_INBOUND_SECRET: 's3cret',
  COST_PER_ASSET_USD_DEFAULT: '0.5',
  COST_PER_PERSONA_DAILY_USD_DEFAULT: '25',
  COST_TENANT_MONTHLY_USD_DEFAULT: '1000',
} satisfies NodeJS.ProcessEnv;

/** The only routes the operator key must not reach. */
const ADMIN_ONLY = [
  'GET /api/v1/audit',
  'GET /api/v1/model-calls',
  'GET /api/v1/vendors',
  'POST /api/v1/vendors/:capability/:vendor/test',
  'POST /api/v1/prompts/:templateId/versions',
  'POST /api/v1/prompts/versions/:versionId/activate',
];

const PUBLIC = ['GET /healthz', 'GET /readyz'];

const name = (route: RegisteredRoute): string => `${route.method} ${route.url}`;
const concrete = (url: string): string => url.replace(/:[A-Za-z]+/g, 'none');

describe('api access control', () => {
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let apiRoutes: RegisteredRoute[];
  let publicRoutes: RegisteredRoute[];

  beforeAll(async () => {
    const built = await buildApp({
      config: loadConfig(env),
      logger: createLogger({ service: 'api', level: 'fatal' }),
    });
    app = built.app;
    await app.ready();
    // Fastify adds a HEAD route for each GET route. It runs the same checks.
    const routes = built.routes.filter((r) => r.method !== 'HEAD');
    apiRoutes = routes.filter((r) => r.url.startsWith('/api/v1/'));
    publicRoutes = routes.filter((r) => !r.url.startsWith('/api/v1/'));
  });

  afterAll(async () => {
    await app.close();
  });

  async function call(route: RegisteredRoute, authorization?: string): Promise<number> {
    const res = await app.inject({
      method: route.method as 'GET',
      url: concrete(route.url),
      headers: authorization === undefined ? {} : { authorization },
      ...(route.method === 'GET' ? {} : { payload: {} }),
    });
    return res.statusCode;
  }

  it('registers the routes this test expects to find', () => {
    expect(apiRoutes.length).toBeGreaterThanOrEqual(49);
    expect(apiRoutes.map(name)).toEqual(expect.arrayContaining(ADMIN_ONLY));
    expect(publicRoutes.map(name).sort()).toEqual([...PUBLIC].sort());
  });

  it('serves the health routes without a key', async () => {
    for (const route of publicRoutes) {
      expect(await call(route), name(route)).toBe(200);
    }
  });

  it('answers 401 on every API route without a key', async () => {
    for (const route of apiRoutes) {
      expect(await call(route), name(route)).toBe(401);
    }
  });

  it.each([
    ['a wrong key', 'Bearer not-a-key'],
    ['the role list the old placeholder accepted', 'Bearer default:admin,operator'],
    ['a tenant name alone', 'Bearer default'],
    ['a valid key without the Bearer scheme', OPERATOR_KEY],
    ['a valid key sent as Basic', `Basic ${ADMIN_KEY}`],
    ['the start of a valid key', `Bearer ${ADMIN_KEY.slice(0, -1)}`],
  ])('answers 401 on every API route with %s', async (_name, authorization) => {
    for (const route of apiRoutes) {
      expect(await call(route, authorization), name(route)).toBe(401);
    }
  });

  it('refuses the operator key on the admin-only routes, and only on those', async () => {
    const refused: string[] = [];
    for (const route of apiRoutes) {
      const status = await call(route, `Bearer ${OPERATOR_KEY}`);
      expect(status, name(route)).not.toBe(401);
      if (status === 403) refused.push(name(route));
    }
    expect(refused.sort()).toEqual([...ADMIN_ONLY].sort());
  });

  it('never refuses the admin key', async () => {
    for (const route of apiRoutes) {
      const status = await call(route, `Bearer ${ADMIN_KEY}`);
      expect([401, 403], name(route)).not.toContain(status);
    }
  });

  it('explains a 401 without repeating the key', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/personas',
      headers: { authorization: 'Bearer some-wrong-key-value' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.headers['www-authenticate']).toBe('Bearer');
    expect(res.json()).toMatchObject({ status: 401, code: 'Unauthorized' });
    expect(res.body).not.toContain('some-wrong-key-value');
  });

  it('explains a 403 with the roles the route needs', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/audit',
      headers: { authorization: `Bearer ${OPERATOR_KEY}` },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ status: 403, code: 'Forbidden' });
    expect(res.body).not.toContain(OPERATOR_KEY);
  });

  it('lets the operator key do the daily work', async () => {
    const authorization = `Bearer ${OPERATOR_KEY}`;
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/personas',
      headers: { authorization },
      payload: { handle: 'access_test', displayName: 'Access Test' },
    });
    expect(created.statusCode).toBe(201);
    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/personas',
      headers: { authorization },
    });
    expect(listed.statusCode).toBe(200);
    const handles = (listed.json() as { items: { handle: string }[] }).items.map((p) => p.handle);
    expect(handles).toContain('access_test');
  });

  it('records which key did the work', async () => {
    const audit = await app.inject({
      method: 'GET',
      url: '/api/v1/audit',
      headers: { authorization: `Bearer ${ADMIN_KEY}` },
    });
    expect(audit.statusCode).toBe(200);
    const entries = (audit.json() as { items: { action: string; actorId: string }[] }).items;
    expect(entries).toContainEqual(
      expect.objectContaining({ action: 'persona.created', actorId: 'operator' }),
    );
  });
});

describe('a route that forgets to check the key', () => {
  const tenants = {
    findByName: async () => ({ id: 't_test', name: 'default' }) as unknown as Tenant,
  } as unknown as TenantRepository;

  async function appWithUncheckedRoute(): Promise<ReturnType<typeof Fastify>> {
    const app = Fastify();
    app.addHook(
      'preHandler',
      makeAuthMiddleware(tenants, { operator: OPERATOR_KEY, admin: ADMIN_KEY }),
    );
    await registerProtectedApi(app, async (instance) => {
      // No requireAuth and no requireRole in the handler.
      instance.get('/unchecked', async () => ({ ok: true }));
    });
    await app.ready();
    return app;
  }

  it('is still refused without a key', async () => {
    const app = await appWithUncheckedRoute();
    const res = await app.inject({ method: 'GET', url: '/api/v1/unchecked' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('is still refused with a wrong key', async () => {
    const app = await appWithUncheckedRoute();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/unchecked',
      headers: { authorization: 'Bearer not-a-key' },
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('is served with a valid key', async () => {
    const app = await appWithUncheckedRoute();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/unchecked',
      headers: { authorization: `Bearer ${OPERATOR_KEY}` },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});
