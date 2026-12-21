import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface TranscribeInput {
  audioPath: string;
  language?: string;
  context: CallContext;
}

export interface TranscriptCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface TranscribeOutput {
  cues: TranscriptCue[];
  language: string;
  model: string;
}

export interface RenderSubtitlesInput {
  videoPath: string;
  cues: TranscriptCue[];
  styleTemplate?: string;
  context: CallContext;
}

export interface RenderSubtitlesOutput {
  burnedInVideoPath?: string;
  srtPath?: string;
  vttPath?: string;
  model: string;
}

export interface SubtitleProvider extends Adapter {
  readonly capability: 'subtitle';
  transcribe(input: TranscribeInput): Promise<ProviderResult<TranscribeOutput>>;
  renderSubtitles(input: RenderSubtitlesInput): Promise<ProviderResult<RenderSubtitlesOutput>>;
}
