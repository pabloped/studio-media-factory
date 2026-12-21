import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  VoiceCloneInput,
  VoiceCloneOutput,
  VoiceProvider,
  VoiceSynthesizeInput,
  VoiceSynthesizeOutput,
} from '../capabilities/voice.js';
import { MOCK_VENDOR, deterministicPath, fakeTelemetry } from './_helpers.js';

export class MockVoiceProvider implements VoiceProvider {
  readonly capability = 'voice' as const;
  readonly vendor = MOCK_VENDOR;

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-tts'],
      maxConcurrent: 4,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async synthesize(input: VoiceSynthesizeInput): Promise<ProviderResult<VoiceSynthesizeOutput>> {
    const wordsPerSec = 2.5;
    const durationMs = Math.round((input.text.split(/\s+/).length / wordsPerSec) * 1000);
    return {
      data: {
        storagePath: deterministicPath('mock/voice', `${input.voiceId}:${input.text}`, 'mp3'),
        durationMs,
        format: input.format ?? 'mp3',
        sampleRate: 44_100,
        model: 'mock-tts',
      },
      telemetry: fakeTelemetry('mock-tts', 'characters'),
    };
  }

  async cloneVoice(input: VoiceCloneInput): Promise<ProviderResult<VoiceCloneOutput>> {
    return {
      data: { vendorVoiceId: `mock-voice-${input.label}`, model: 'mock-tts' },
      telemetry: fakeTelemetry('mock-tts', 'calls'),
    };
  }
}
