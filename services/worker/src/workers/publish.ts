import { newPrefixedId, NotFoundError, ValidationError } from '@aivg/core';
import type { PublishedPost } from '@aivg/domain';
import type { PublishingProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface PublishJob extends BaseJobPayload {
  scheduleId: string;
}

export function registerPublishWorker(runtime: Runtime): void {
  registerStageWorker<PublishJob>(runtime, 'publishing', async (payload, rt) => {
    const schedule = await rt.persistence.publishingSchedules.findById(payload.scheduleId);
    if (!schedule) throw new NotFoundError(`Schedule not found: ${payload.scheduleId}`);
    if (schedule.status !== 'pending') return;
    const account = await rt.persistence.publishingAccounts.findById(schedule.accountId);
    if (!account) throw new NotFoundError(`Account not found: ${schedule.accountId}`);
    const asset = await rt.persistence.assets.findById(schedule.assetId);
    if (!asset) throw new NotFoundError(`Asset not found: ${schedule.assetId}`);

    // Block if any review task is pending or rejected for this asset.
    const reviews = await rt.persistence.reviewTasks.listByAsset(asset.id);
    if (reviews.some((r) => r.status === 'pending')) {
      throw new ValidationError('Asset has pending review tasks; cannot publish.');
    }
    if (reviews.some((r) => r.status === 'rejected')) {
      throw new ValidationError('Asset has rejected review tasks; cannot publish.');
    }

    await rt.persistence.publishingSchedules.update({ ...schedule, status: 'publishing' });
    const result = await rt.router.call<PublishingProvider, { platformPostId: string; postedAt: string; permalink: string }>(
      {
        capability: 'publishing',
        context: { tenantId: account.tenantId, personaId: account.personaId },
      },
      async (adapter) => {
        const out = await adapter.publishPost({
          assetPath: asset.storagePath,
          caption: schedule.caption,
          hashtags: schedule.hashtags,
          scheduledFor: schedule.scheduledFor,
          accountId: account.accountHandle,
          context: { tenantId: account.tenantId, personaId: account.personaId },
        });
        return { data: out.data, telemetry: out.telemetry };
      },
    );

    const post: PublishedPost = {
      id: newPrefixedId('pp'),
      scheduleId: schedule.id,
      platform: account.platform,
      platformPostId: result.data.platformPostId,
      publishedAt: result.data.postedAt,
      permalink: result.data.permalink,
      createdAt: new Date().toISOString(),
    };
    await rt.persistence.publishedPosts.create(post);
    await rt.persistence.publishingSchedules.update({ ...schedule, status: 'published' });
    await rt.pipeline.audit(account.tenantId, 'system', 'post.published', 'PublishedPost', post.id, {
      platform: post.platform,
      platformPostId: post.platformPostId,
    });
  });
}
