import type { AnalyticsMetrics } from '@aivg/domain';
import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface PullMetricsInput {
  platformPostId: string;
  accountId: string;
  windowFromIso?: string;
  windowToIso?: string;
  context: CallContext;
}

export interface PullMetricsOutput {
  capturedAt: string;
  metrics: AnalyticsMetrics;
  raw: Record<string, unknown>;
}

export interface SubscribeWebhookInput {
  accountId: string;
  callbackUrl: string;
  context: CallContext;
}

export interface SubscribeWebhookOutput {
  subscriptionId: string;
}

export interface AnalyticsProvider extends Adapter {
  readonly capability: 'analytics';
  readonly platform: string;
  pullMetrics(input: PullMetricsInput): Promise<ProviderResult<PullMetricsOutput>>;
  subscribeWebhook(input: SubscribeWebhookInput): Promise<ProviderResult<SubscribeWebhookOutput>>;
}
