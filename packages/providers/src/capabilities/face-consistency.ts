import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface FaceEmbedInput {
  imagePath: string;
  context: CallContext;
}

export interface FaceEmbedOutput {
  vector: number[];
  model: string;
}

export interface FaceScoreInput {
  imagePath: string;
  identityRefVector: number[];
  context: CallContext;
}

export interface FaceScoreOutput {
  score: number;
  model: string;
}

export interface FaceTransferInput {
  imagePath: string;
  identityRefVector: number[];
  context: CallContext;
}

export interface FaceTransferOutput {
  storagePath: string;
  model: string;
}

export interface FaceConsistencyProvider extends Adapter {
  readonly capability: 'face-consistency';
  embed(input: FaceEmbedInput): Promise<ProviderResult<FaceEmbedOutput>>;
  score(input: FaceScoreInput): Promise<ProviderResult<FaceScoreOutput>>;
  transfer(input: FaceTransferInput): Promise<ProviderResult<FaceTransferOutput>>;
}
