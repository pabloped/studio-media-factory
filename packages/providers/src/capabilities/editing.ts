import type { Adapter, CallContext, ProviderResult } from '../common.js';

/**
 * How long a `fade` between two clips lasts. The two clips overlap for this
 * long, so each fade takes this much from the total length of the video.
 */
export const FADE_TRANSITION_MS = 500;

export interface TimelineClip {
  sourcePath: string;
  startMs: number;
  endMs: number;
  type: 'video' | 'image' | 'audio';
  /** Camera motion applied to this clip (multi-shot / image-only).
   *  Implemented via ffmpeg `zoompan` filter. Default: 'static'. */
  motion?: 'static' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
  /** How to enter this clip from the previous one. `cut` = hard cut
   *  (default); `fade` = 0.5 s xfade. Triggers the xfade-chain
   *  filtergraph in the multi-clip path. */
  transitionIn?: 'cut' | 'fade';
}

export interface TimelineOverlay {
  type: 'text' | 'image' | 'caption';
  startMs: number;
  endMs: number;
  payload: Record<string, unknown>;
}

export interface Timeline {
  clips: TimelineClip[];
  overlays: TimelineOverlay[];
  /** Multiple audio tracks are mixed together via ffmpeg `amix`.
   *  Convention: index 0 is the primary (voice/narrator) at volume 1.0;
   *  index 1+ are background tracks (music) at lower volume (0.10-0.20). */
  audioTracks: { sourcePath: string; volume: number }[];
  width: number;
  height: number;
  fps: number;
}

export interface CompositeInput {
  timeline: Timeline;
  context: CallContext;
}

export interface CompositeOutput {
  storagePath: string;
  durationMs: number;
  format: string;
  model: string;
}

export interface EditingProvider extends Adapter {
  readonly capability: 'editing';
  composite(input: CompositeInput): Promise<ProviderResult<CompositeOutput>>;
}
