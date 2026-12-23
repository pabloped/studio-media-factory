import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  IdentityRef,
  ImageGenerationInput,
  ImageGenerationOutput,
  ImageProvider,
} from '../capabilities/image.js';
import { MOCK_VENDOR, deterministicPath, fakeTelemetry } from './_helpers.js';

export class MockImageProvider implements ImageProvider {
  readonly capability = 'image' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-image-still'],
      supportsIdentity: true,
      maxConcurrent: 4,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async generateImage(input: ImageGenerationInput): Promise<ProviderResult<ImageGenerationOutput>> {
    return this.generate(input, undefined);
  }

  async generateImageWithIdentity(
    input: ImageGenerationInput,
    identity: IdentityRef,
  ): Promise<ProviderResult<ImageGenerationOutput>> {
    return this.generate(input, identity);
  }

  private async generate(
    input: ImageGenerationInput,
    identity: IdentityRef | undefined,
  ): Promise<ProviderResult<ImageGenerationOutput>> {
    const [width, height] = parseAspect(input.aspect);
    const images = Array.from({ length: input.count }, (_, i) => ({
      storagePath: deterministicPath(
        'mock/image',
        `${identity?.personaId ?? 'anon'}:${input.prompt}:${i}`,
        'png',
      ),
      width,
      height,
      seed: input.seed ?? i,
      model: 'mock-image-still',
    }));
    return {
      data: { images },
      telemetry: fakeTelemetry('mock-image-still', 'calls'),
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
    case '2:3':
      return [1080, 1620];
    default:
      return [1080, 1080];
  }
}
