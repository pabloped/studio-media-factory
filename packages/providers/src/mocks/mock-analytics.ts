import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  AnalyticsProvider,
  PullMetricsInput,
  PullMetricsOutput,
  SubscribeWebhookInput,
  SubscribeWebhookOutput,
} from '../capabilities/analytics.js';
import { MOCK_VENDOR, fakeTelemetry } from './_helpers.js';

export class MockAnalyticsProvider implements AnalyticsProvider {
  readonly capability = 'analytics' as const;
  readonly vendor = MOCK_VENDOR;
  readonly platform: string;

  constructor(platform = 'mock-platform') {
    this.platform = platform;
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: [`${this.platform}-analytics-mock`],
      maxConcurrent: 4,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async pullMetrics(_input: PullMetricsInput): Promise<ProviderResult<PullMetricsOutput>> {
    return {
      data: {
        capturedAt: new Date().toISOString(),
        metrics: {
          impressions: 0,
          views: 0,
          watchTimeSec: 0,
          likes: 0,
          comments: 0,
          shares: 0,
          saves: 0,
          follows: 0,
          conversions: 0,
        },
        raw: {},
      },
      telemetry: fakeTelemetry(`${this.platform}-analytics-mock`, 'calls'),
    };
  }

  async subscribeWebhook(
    input: SubscribeWebhookInput,
  ): Promise<ProviderResult<SubscribeWebhookOutput>> {
    return {
      data: { subscriptionId: `sub_mock_${input.accountId}` },
      telemetry: fakeTelemetry(`${this.platform}-analytics-mock`, 'calls'),
    };
  }
}
