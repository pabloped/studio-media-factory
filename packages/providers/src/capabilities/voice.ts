import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface VoiceSynthesizeInput {
  text: string;
  voiceId: string;
  language: string;
  speed?: number;
  pitch?: number;
  format?: 'mp3' | 'wav' | 'ogg';
  context: CallContext;
}

export interface VoiceSynthesizeOutput {
  storagePath: string;
  durationMs: number;
  format: string;
  sampleRate: number;
  model: string;
}

export interface VoiceCloneInput {
  samplePaths: string[];
  label: string;
  context: CallContext;
}

export interface VoiceCloneOutput {
  vendorVoiceId: string;
  model: string;
}

export interface VoiceProvider extends Adapter {
  readonly capability: 'voice';
  synthesize(input: VoiceSynthesizeInput): Promise<ProviderResult<VoiceSynthesizeOutput>>;
  cloneVoice(input: VoiceCloneInput): Promise<ProviderResult<VoiceCloneOutput>>;
}
