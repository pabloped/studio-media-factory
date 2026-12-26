import { randomBytes, randomUUID } from 'node:crypto';
import type { AppConfig, Logger } from '@aivg/core';
import { withLogContext } from '@aivg/core';
import Fastify, { type FastifyInstance } from 'fastify';
import { inProcessFetch } from './agent/in-process-fetch.js';
import { AgentService } from './agent/service.js';
import { makeAuthMiddleware, requireAuth } from './auth/middleware.js';
import { composeDependencies, type AppDependencies } from './composition.js';
import { toApiProblem } from './http/problem.js';
import { registerAgentRoutes } from './http/routes/agent.js';
import { registerHealthRoutes } from './http/routes/health.js';
import { registerAllRoutes } from './http/routes/index.js';

export interface BuildAppOptions {
  config: AppConfig;
  logger: Logger;
  /** Time between two looks at a job by the agent. The tests shorten it. */
  agentPollIntervalMs?: number;
}

const CORRELATION_HEADER = 'x-correlation-id';

export const API_PREFIX = '/api/v1';

/**
 * Registers routes under /api/v1 behind the key check. Every route registered
 * here needs a valid key, including a route that forgets to check. The routes
 * then check the role they need.
 */
export async function registerProtectedApi(
  app: FastifyInstance,
  register: (instance: FastifyInstance) => Promise<void>,
): Promise<void> {
  await app.register(
    async (instance) => {
      instance.addHook('preHandler', async (request) => {
        requireAuth(request);
      });
      await register(instance);
    },
    { prefix: API_PREFIX },
  );
}

/** A route the app serves, as registered: `GET /api/v1/personas/:id`. */
export interface RegisteredRoute {
  method: string;
  url: string;
}

export async function buildApp(
  options: BuildAppOptions,
): Promise<{
  app: FastifyInstance;
  runtime: AppDependencies;
  routes: RegisteredRoute[];
  agent: AgentService;
}> {
  const runtime = await composeDependencies(options.config, options.logger);
  // No logger of Fastify: the app writes one line for each request itself,
  // in the onResponse hook below.
  const app = Fastify({ logger: false });

  // The agent works through the routes of this app, with a key of its own
  // that is made here and never leaves the process.
  const agentKey = randomBytes(32).toString('hex');
  const agent = new AgentService({
    runtime,
    fetch: inProcessFetch(app),
    agentKey,
    ...(options.agentPollIntervalMs !== undefined && {
      pollIntervalMs: options.agentPollIntervalMs,
    }),
  });

  // The list of routes lets the access tests check every one of them.
  const routes: RegisteredRoute[] = [];
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) routes.push({ method, url: route.url });
  });

  app.addHook('onRequest', async (request, reply) => {
    const correlationId =
      (request.headers[CORRELATION_HEADER] as string | undefined) ?? randomUUID();
    reply.header(CORRELATION_HEADER, correlationId);
    request.correlationId = correlationId;
  });

  app.addHook(
    'preHandler',
    makeAuthMiddleware(runtime.persistence.tenants, {
      operator: options.config.API_KEY_OPERATOR,
      admin: options.config.API_KEY_ADMIN,
      agent: agentKey,
    }),
  );

  app.addHook('preHandler', async (request) => {
    const correlationId = request.correlationId;
    return new Promise<void>((resolve) => {
      withLogContext(
        {
          ...(correlationId !== undefined && { correlationId }),
          ...(request.auth?.tenantId !== undefined && { tenantId: request.auth.tenantId }),
        },
        () => resolve(),
      );
    });
  });

  app.addHook('onResponse', async (request, reply) => {
    runtime.logger.info(
      {
        correlationId: request.correlationId,
        method: request.method,
        url: request.url,
        status: reply.statusCode,
        durationMs: reply.elapsedTime,
      },
      'request',
    );
  });

  app.setErrorHandler((thrown, request, reply) => {
    // Anything can be thrown, so Fastify gives the handler an unknown value.
    const error = thrown instanceof Error ? thrown : new Error(String(thrown));
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 401) {
      return reply
        .status(401)
        .header('www-authenticate', 'Bearer')
        .type('application/problem+json')
        .send({
          type: 'https://errors.aivg/Unauthorized',
          title: 'Unauthorized',
          status: 401,
          detail: error.message,
          code: 'Unauthorized',
        });
    }
    if (status === 403) {
      return reply
        .status(403)
        .type('application/problem+json')
        .send({
          type: 'https://errors.aivg/Forbidden',
          title: 'Forbidden',
          status: 403,
          detail: error.message,
          code: 'Forbidden',
        });
    }
    const problem = toApiProblem(error);
    runtime.logger.warn(
      {
        correlationId: request.correlationId,
        url: request.url,
        method: request.method,
        problem,
        err: { message: error.message, name: error.name },
      },
      'request error',
    );
    reply.status(problem.status).type('application/problem+json').send(problem);
  });

  await registerHealthRoutes(app, runtime);
  await registerProtectedApi(app, async (instance) => {
    await registerAllRoutes(instance, runtime);
    await registerAgentRoutes(instance, runtime, agent);
  });

  // A run that the last process left unfinished is closed as interrupted,
  // and the runs of this process end when the app closes.
  await agent.markInterrupted();
  app.addHook('onClose', async () => {
    await agent.stop();
  });

  return { app, runtime, routes, agent };
}
