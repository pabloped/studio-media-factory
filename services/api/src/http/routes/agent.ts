import { createAgentRunRequest } from '@aivg/contracts';
import { NotFoundError, ValidationError } from '@aivg/core';
import type { FastifyInstance } from 'fastify';
import type { AgentService } from '../../agent/service.js';
import { requireAuth, requireRole } from '../../auth/middleware.js';
import type { AppDependencies } from '../../composition.js';

/**
 * The agent: give it a goal, follow what it does, stop it.
 *
 *   POST /agent/runs             start a run; answers at once
 *   GET  /agent/runs             the runs, the most recent first
 *   GET  /agent/runs/:id         one run with its trace, step by step
 *   POST /agent/runs/:id/cancel  stop a run before its next step
 */
export async function registerAgentRoutes(
  app: FastifyInstance,
  rt: AppDependencies,
  agent: AgentService,
): Promise<void> {
  app.post('/agent/runs', async (request, reply) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const parsed = createAgentRunRequest.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid agent run request', {
        details: { issues: parsed.error.issues },
      });
    }
    const run = await agent.start({
      tenantId: ctx.tenantId,
      startedBy: ctx.actorId,
      goal: parsed.data.goal,
      ...(parsed.data.level !== undefined && { level: parsed.data.level }),
      ...(parsed.data.maxSteps !== undefined && { maxSteps: parsed.data.maxSteps }),
      ...(parsed.data.maxCostUSD !== undefined && { maxCostUSD: parsed.data.maxCostUSD }),
      ...(parsed.data.maxDurationSec !== undefined && {
        maxDurationSec: parsed.data.maxDurationSec,
      }),
    });
    reply.status(202).send(run);
  });

  app.get('/agent/runs', async (request) => {
    const ctx = requireAuth(request);
    const query = request.query as { cursor?: string; limit?: string };
    return rt.persistence.agentRuns.listByTenant(ctx.tenantId, {
      ...(query.cursor !== undefined && { cursor: query.cursor }),
      ...(query.limit !== undefined && { limit: parseInt(query.limit, 10) }),
    });
  });

  app.get('/agent/runs/:id', async (request) => {
    const ctx = requireAuth(request);
    const { id } = request.params as { id: string };
    const run = await rt.persistence.agentRuns.findById(ctx.tenantId, id);
    if (!run) throw new NotFoundError(`Agent run not found: ${id}`);
    return { ...run, steps: await rt.persistence.agentSteps.listByRun(run.id) };
  });

  app.post('/agent/runs/:id/cancel', async (request) => {
    const ctx = requireRole(request, 'admin', 'operator');
    const { id } = request.params as { id: string };
    const run = await rt.persistence.agentRuns.findById(ctx.tenantId, id);
    if (!run) throw new NotFoundError(`Agent run not found: ${id}`);
    if (run.status !== 'running') {
      throw new ValidationError(`The run has already ended: ${run.status}.`);
    }
    if (!agent.cancel(run.id)) {
      throw new ValidationError('The run is not being worked on by this process.');
    }
    return { id: run.id, cancelling: true };
  });
}
