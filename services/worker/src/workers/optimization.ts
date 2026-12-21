import { newPrefixedId, NotFoundError } from '@aivg/core';
import type { OptimizationProposal } from '@aivg/domain';
import type { Runtime } from '@aivg/runtime';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface OptimizeJob extends BaseJobPayload {
  tenantId: string;
  personaId: string;
  objective?: 'views' | 'watchTime' | 'engagement';
}

/**
 * Reads recent published posts + analytics for the persona, ranks them on a
 * simple objective, and persists a proposal that an operator must explicitly
 * approve. Auto-apply is gated by FEATURE_OPTIMIZATION_AUTO_APPLY.
 */
export function registerOptimizationWorker(runtime: Runtime): void {
  registerStageWorker<OptimizeJob>(runtime, 'optimization', async (payload, rt) => {
    const persona = await rt.persistence.personas.findById(payload.tenantId, payload.personaId);
    if (!persona) throw new NotFoundError(`Persona not found: ${payload.personaId}`);
    const accounts = await rt.persistence.publishingAccounts.listByPersona(persona.id);
    const allPosts: { id: string; score: number }[] = [];
    for (const account of accounts) {
      const page = await rt.persistence.publishedPosts.listByAccount(account.id, { limit: 50 });
      for (const post of page.items) {
        const snapshots = await rt.persistence.analyticsSnapshots.listByPost(post.id);
        const latest = snapshots.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0];
        if (!latest) continue;
        const m = latest.metrics;
        const score =
          payload.objective === 'watchTime'
            ? m.watchTimeSec
            : payload.objective === 'engagement'
            ? m.likes + m.comments + m.shares + m.saves
            : m.views;
        allPosts.push({ id: post.id, score });
      }
    }
    allPosts.sort((a, b) => b.score - a.score);
    const top = allPosts.slice(0, 5);
    const bottom = allPosts.slice(-5);

    const proposal: OptimizationProposal = {
      id: newPrefixedId('op'),
      tenantId: persona.tenantId,
      personaId: persona.id,
      templateName: 'scripts.generate',
      rationale: `Top posts averaged ${avgScore(top).toFixed(2)} vs bottom ${avgScore(bottom).toFixed(2)} for objective ${payload.objective ?? 'views'}.`,
      proposedChanges: {
        suggestion: 'Lean into the hook structure of top posts for next batch',
        objective: payload.objective ?? 'views',
      },
      status: 'draft',
      evidencePostIds: [...top.map((t) => t.id), ...bottom.map((b) => b.id)],
      score: avgScore(top) - avgScore(bottom),
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.optimizationProposals.create(proposal);
    await rt.pipeline.audit(persona.tenantId, 'system', 'optimization.proposal_created', 'OptimizationProposal', proposal.id, {
      objective: payload.objective ?? 'views',
    });
  });
}

function avgScore(items: { score: number }[]): number {
  if (items.length === 0) return 0;
  return items.reduce((s, i) => s + i.score, 0) / items.length;
}
