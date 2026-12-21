import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  AvatarLipsyncProvider,
  LipsyncInput,
  LipsyncOutput,
} from '../capabilities/lipsync.js';
import { MOCK_VENDOR, deterministicPath, fakeTelemetry } from './_helpers.js';

export class MockLipsyncProvider implements AvatarLipsyncProvider {
  readonly capability = 'lipsync' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-lipsync'],
      supportsIdentity: true,
      maxConcurrent: 1,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async renderTalkingHead(input: LipsyncInput): Promise<ProviderResult<LipsyncOutput>> {
    return {
      data: {
        storagePath: deterministicPath(
          'mock/lipsync',
          `${input.audioPath}:${input.identityImagePath}`,
          'mp4',
        ),
        durationMs: 5_000,
        width: 1080,
        height: 1920,
        model: 'mock-lipsync',
      },
      telemetry: fakeTelemetry('mock-lipsync', 'seconds'),
    };
  }
}
