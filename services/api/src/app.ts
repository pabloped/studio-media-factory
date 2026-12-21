import { randomUUID } from 'node:crypto';
import type { AppConfig, Logger } from '@aivg/core';
import { toProblemDetail, withLogContext } from '@aivg/core';
import Fastify, { type FastifyInstance } from 'fastify';
import { makeAuthMiddleware } from './auth/middleware.js';
import { composeDependencies, type AppDependencies } from './composition.js';
import { registerHealthRoutes } from './http/routes/health.js';
import { registerAllRoutes } from './http/routes/index.js';

export interface BuildAppOptions {
  config: AppConfig;
  logger: Logger;
}

const CORRELATION_HEADER = 'x-correlation-id';

export async function buildApp(
  options: BuildAppOptions,
): Promise<{ app: FastifyInstance; runtime: AppDependencies }> {
  const runtime = await composeDependencies(options.config, options.logger);
  const app = Fastify({ logger: false, disableRequestLogging: true });

  app.addHook('onRequest', async (request, reply) => {
    const correlationId =
      (request.headers[CORRELATION_HEADER] as string | undefined) ?? randomUUID();
    reply.header(CORRELATION_HEADER, correlationId);
    request.correlationId = correlationId;
  });

  app.addHook('preHandler', makeAuthMiddleware(runtime.persistence.tenants));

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

  app.setErrorHandler((error, request, reply) => {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 401) {
      return reply
        .status(401)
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
    const problem = toProblemDetail(error);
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
  await app.register(
    async (instance) => {
      await registerAllRoutes(instance, runtime);
    },
    { prefix: '/api/v1' },
  );

  return { app, runtime };
}
