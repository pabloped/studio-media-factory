import type { AspectRatio } from '@aivg/domain';
import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface VideoFromPromptInput {
  prompt: string;
  durationSec: number;
  fps: number;
  aspect: AspectRatio;
  seed?: number;
  context: CallContext;
}

export interface VideoFromImageInput {
  imagePath: string;
  motionPrompt?: string;
  durationSec: number;
  fps: number;
  aspect: AspectRatio;
  seed?: number;
  context: CallContext;
}

export interface VideoFromStoryboardInput {
  framePaths: string[];
  motionPrompt?: string;
  fps: number;
  aspect: AspectRatio;
  context: CallContext;
}

export interface VideoOutput {
  storagePath: string;
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  model: string;
}

export interface VideoProvider extends Adapter {
  readonly capability: 'video';
  generateFromPrompt(input: VideoFromPromptInput): Promise<ProviderResult<VideoOutput>>;
  generateFromImage(input: VideoFromImageInput): Promise<ProviderResult<VideoOutput>>;
  generateFromStoryboard(input: VideoFromStoryboardInput): Promise<ProviderResult<VideoOutput>>;
}
