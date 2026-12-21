import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  RenderSubtitlesInput,
  RenderSubtitlesOutput,
  SubtitleProvider,
  TranscribeInput,
  TranscribeOutput,
} from '../capabilities/subtitle.js';
import { MOCK_VENDOR, deterministicPath, fakeTelemetry } from './_helpers.js';

export class MockSubtitleProvider implements SubtitleProvider {
  readonly capability = 'subtitle' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-subtitle'],
      maxConcurrent: 4,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async transcribe(input: TranscribeInput): Promise<ProviderResult<TranscribeOutput>> {
    return {
      data: {
        cues: [{ startMs: 0, endMs: 1000, text: '[mock cue]' }],
        language: input.language ?? 'en',
        model: 'mock-subtitle',
      },
      telemetry: fakeTelemetry('mock-subtitle', 'seconds'),
    };
  }

  async renderSubtitles(
    input: RenderSubtitlesInput,
  ): Promise<ProviderResult<RenderSubtitlesOutput>> {
    return {
      data: {
        burnedInVideoPath: deterministicPath('mock/subtitled', input.videoPath, 'mp4'),
        srtPath: deterministicPath('mock/srt', input.videoPath, 'srt'),
        vttPath: deterministicPath('mock/vtt', input.videoPath, 'vtt'),
        model: 'mock-subtitle',
      },
      telemetry: fakeTelemetry('mock-subtitle', 'seconds'),
    };
  }
}
