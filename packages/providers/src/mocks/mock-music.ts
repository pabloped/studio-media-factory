import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  MusicProvider,
  PickMusicInput,
  PickMusicOutput,
} from '../capabilities/music.js';
import { MOCK_VENDOR, fakeTelemetry } from './_helpers.js';

export class MockMusicProvider implements MusicProvider {
  readonly capability = 'music' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-music'],
      maxConcurrent: 8,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async pickTrack(input: PickMusicInput): Promise<ProviderResult<PickMusicOutput>> {
    return {
      data: {
        // Synthetic path — composite worker should NOT add this to the
        // timeline if it's a mock (or it must readFile a non-existent
        // file). Real callers gate the music step on the provider being
        // a real one (see composite worker's music block).
        trackPath: `/mock/music/${input.mood.replace(/\s+/g, '-')}.mp3`,
        trackTitle: `[mock] ${input.mood}`,
        trackLicense: 'mock',
        durationSec: input.desiredDurationSec,
      },
      telemetry: fakeTelemetry('mock-music', 'seconds'),
    };
  }
}
