import { newPrefixedId, NotFoundError } from '@aivg/core';
import type { AnalyticsSnapshot } from '@aivg/domain';
import type { AnalyticsProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface AnalyticsJob extends BaseJobPayload {
  postId: string;
}

export function registerAnalyticsWorker(runtime: Runtime): void {
  registerStageWorker<AnalyticsJob>(runtime, 'analytics', async (payload, rt) => {
    const post = await rt.persistence.publishedPosts.findById(payload.postId);
    if (!post) throw new NotFoundError(`Published post not found: ${payload.postId}`);
    const schedule = await rt.persistence.publishingSchedules.findById(post.scheduleId);
    if (!schedule) return;
    const account = await rt.persistence.publishingAccounts.findById(schedule.accountId);
    if (!account) return;

    const result = await rt.router.call<AnalyticsProvider, { capturedAt: string; metrics: AnalyticsSnapshot['metrics']; raw: Record<string, unknown> }>(
      {
        capability: 'analytics',
        context: { tenantId: account.tenantId, personaId: account.personaId },
      },
      async (adapter) => {
        const out = await adapter.pullMetrics({
          platformPostId: post.platformPostId,
          accountId: account.accountHandle,
          context: { tenantId: account.tenantId, personaId: account.personaId },
        });
        return {
          data: { capturedAt: out.data.capturedAt, metrics: out.data.metrics, raw: out.data.raw },
          telemetry: out.telemetry,
        };
      },
    );

    if (await rt.persistence.analyticsSnapshots.exists(post.id, result.data.capturedAt)) return;
    const snapshot: AnalyticsSnapshot = {
      id: newPrefixedId('an'),
      postId: post.id,
      capturedAt: result.data.capturedAt,
      metrics: result.data.metrics,
      raw: result.data.raw,
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.analyticsSnapshots.create(snapshot);
    await rt.pipeline.audit(account.tenantId, 'system', 'analytics.recorded', 'AnalyticsSnapshot', snapshot.id, {
      postId: post.id,
    });
  });
}
