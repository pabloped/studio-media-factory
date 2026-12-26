import type { FastifyInstance } from 'fastify';
import type { AppDependencies } from '../../composition.js';

interface BuildInfo {
  service: 'api';
  version: string;
  commit: string;
  startedAt: string;
}

const startedAt = new Date().toISOString();
const buildInfo: BuildInfo = {
  service: 'api',
  version: process.env.npm_package_version ?? '0.1.0',
  commit: process.env.GIT_COMMIT ?? 'dev',
  startedAt,
};

export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: AppDependencies,
): Promise<void> {
  app.get('/healthz', async (_request, reply) => {
    reply.send({ status: 'ok', ...buildInfo });
  });

  app.get('/readyz', async (_request, reply) => {
    const checks: Record<string, { healthy: boolean; detail?: string }> = {};

    // Where the records are kept. In memory there is nothing to reach. With
    // Postgres, read one small table to see that it answers.
    if (deps.config.DATABASE_URL) {
      try {
        await deps.persistence.tenants.list();
        checks.persistence = { healthy: true, detail: 'postgres' };
      } catch {
        checks.persistence = { healthy: false, detail: 'postgres: cannot be reached' };
      }
    } else {
      checks.persistence = { healthy: true, detail: 'in-memory' };
    }
    checks.queue = { healthy: true, detail: `backend=${deps.config.QUEUE_BACKEND}` };

    // Storage health via the configured adapter.
    const storageVendor = deps.registry.fallbackChain('storage')[0] ?? 'mock';
    const storage = deps.registry.get('storage', storageVendor);
    const storageHealth = await storage.healthCheck();
    checks.storage = { healthy: storageHealth.healthy, ...(storageHealth.detail !== undefined && { detail: storageHealth.detail }) };

    // Optional providers: report local-comfy if registered.
    if (deps.registry.list('image').some((a) => a.vendor === 'local-comfy')) {
      const comfy = deps.registry.get('image', 'local-comfy');
      const h = await comfy.healthCheck();
      checks['image:local-comfy'] = { healthy: h.healthy, ...(h.detail !== undefined && { detail: h.detail }) };
    }

    const allHealthy = Object.values(checks).every((c) => c.healthy);
    reply.status(allHealthy ? 200 : 503).send({
      status: allHealthy ? 'ready' : 'degraded',
      checks,
      ...buildInfo,
    });
  });
}
