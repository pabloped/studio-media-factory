import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  CompositeInput,
  CompositeOutput,
  EditingProvider,
} from '../capabilities/editing.js';
import { MOCK_VENDOR, deterministicPath, fakeTelemetry } from './_helpers.js';

export class MockEditingProvider implements EditingProvider {
  readonly capability = 'editing' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-editor'],
      maxConcurrent: 1,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async composite(input: CompositeInput): Promise<ProviderResult<CompositeOutput>> {
    const totalMs = input.timeline.clips.reduce(
      (sum, clip) => Math.max(sum, clip.endMs),
      0,
    );
    return {
      data: {
        storagePath: deterministicPath(
          'mock/composite',
          `${input.timeline.clips.map((c) => c.sourcePath).join(',')}`,
          'mp4',
        ),
        durationMs: totalMs,
        format: 'mp4',
        model: 'mock-editor',
      },
      telemetry: fakeTelemetry('mock-editor', 'seconds'),
    };
  }
}
