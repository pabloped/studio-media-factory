import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  FaceConsistencyProvider,
  FaceEmbedInput,
  FaceEmbedOutput,
  FaceScoreInput,
  FaceScoreOutput,
  FaceTransferInput,
  FaceTransferOutput,
} from '../capabilities/face-consistency.js';
import { MOCK_VENDOR, deterministicPath, fakeTelemetry } from './_helpers.js';

export class MockFaceConsistencyProvider implements FaceConsistencyProvider {
  readonly capability = 'face-consistency' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-face-embed'],
      maxConcurrent: 8,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async embed(_input: FaceEmbedInput): Promise<ProviderResult<FaceEmbedOutput>> {
    return {
      data: { vector: new Array(128).fill(0), model: 'mock-face-embed' },
      telemetry: fakeTelemetry('mock-face-embed', 'calls'),
    };
  }

  async score(_input: FaceScoreInput): Promise<ProviderResult<FaceScoreOutput>> {
    return {
      data: { score: 0.95, model: 'mock-face-embed' },
      telemetry: fakeTelemetry('mock-face-embed', 'calls'),
    };
  }

  async transfer(input: FaceTransferInput): Promise<ProviderResult<FaceTransferOutput>> {
    return {
      data: {
        storagePath: deterministicPath('mock/face-transfer', input.imagePath, 'png'),
        model: 'mock-face-embed',
      },
      telemetry: fakeTelemetry('mock-face-embed', 'calls'),
    };
  }
}
