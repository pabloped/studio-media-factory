import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  GetPostStatusInput,
  GetPostStatusOutput,
  PublishPostInput,
  PublishPostOutput,
  PublishingProvider,
} from '../capabilities/publishing.js';
import { MOCK_VENDOR, fakeTelemetry } from './_helpers.js';

export class MockPublishingProvider implements PublishingProvider {
  readonly capability = 'publishing' as const;
  readonly vendor = MOCK_VENDOR;
  readonly platform: string;

  constructor(platform = 'mock-platform') {
    this.platform = platform;
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: [`${this.platform}-mock`],
      maxConcurrent: 4,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async publishPost(_input: PublishPostInput): Promise<ProviderResult<PublishPostOutput>> {
    const platformPostId = `mock_${Date.now()}`;
    return {
      data: {
        platformPostId,
        postedAt: new Date().toISOString(),
        permalink: `https://${this.platform}.example/posts/${platformPostId}`,
      },
      telemetry: fakeTelemetry(`${this.platform}-mock`, 'calls'),
    };
  }

  async getPostStatus(
    _input: GetPostStatusInput,
  ): Promise<ProviderResult<GetPostStatusOutput>> {
    return {
      data: { status: 'live' },
      telemetry: fakeTelemetry(`${this.platform}-mock`, 'calls'),
    };
  }
}
