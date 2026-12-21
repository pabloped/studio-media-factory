import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface LipsyncInput {
  audioPath: string;
  identityImagePath: string;
  background?: string;
  framing?: 'closeup' | 'medium' | 'wide';
  context: CallContext;
}

export interface LipsyncOutput {
  storagePath: string;
  durationMs: number;
  width: number;
  height: number;
  model: string;
}

export interface AvatarLipsyncProvider extends Adapter {
  readonly capability: 'lipsync';
  renderTalkingHead(input: LipsyncInput): Promise<ProviderResult<LipsyncOutput>>;
}
