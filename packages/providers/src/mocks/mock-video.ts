import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  VideoFromImageInput,
  VideoFromPromptInput,
  VideoFromStoryboardInput,
  VideoOutput,
  VideoProvider,
} from '../capabilities/video.js';
import { MOCK_VENDOR, deterministicPath, fakeTelemetry } from './_helpers.js';

export class MockVideoProvider implements VideoProvider {
  readonly capability = 'video' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-video'],
      maxConcurrent: 1,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async generateFromPrompt(input: VideoFromPromptInput): Promise<ProviderResult<VideoOutput>> {
    return this.fakeOutput(input.durationSec, input.fps, input.aspect, input.prompt);
  }

  async generateFromImage(input: VideoFromImageInput): Promise<ProviderResult<VideoOutput>> {
    return this.fakeOutput(input.durationSec, input.fps, input.aspect, input.imagePath);
  }

  async generateFromStoryboard(
    input: VideoFromStoryboardInput,
  ): Promise<ProviderResult<VideoOutput>> {
    const duration = input.framePaths.length / input.fps;
    return this.fakeOutput(duration, input.fps, input.aspect, input.framePaths.join(','));
  }

  private fakeOutput(
    durationSec: number,
    fps: number,
    aspect: string,
    salt: string,
  ): ProviderResult<VideoOutput> {
    const [width, height] = parseAspect(aspect);
    return {
      data: {
        storagePath: deterministicPath('mock/video', salt, 'mp4'),
        durationMs: Math.round(durationSec * 1000),
        width,
        height,
        fps,
        model: 'mock-video',
      },
      telemetry: fakeTelemetry('mock-video', 'seconds'),
    };
  }
}

function parseAspect(aspect: string): [number, number] {
  switch (aspect) {
    case '9:16':
      return [1080, 1920];
    case '1:1':
      return [1080, 1080];
    case '16:9':
      return [1920, 1080];
    case '4:5':
      return [1080, 1350];
    default:
      return [1080, 1080];
  }
}
