import type { Adapter, CallContext, ProviderResult } from '../common.js';

/**
 * Music capability — picks a single background track to mix under a
 * video's narration. Implementations:
 *   - LocalMusicLibraryProvider: chooses from a tagged file library.
 *   - (future) SunoApiMusicProvider, MubertMusicProvider — generates
 *     a fresh track at the requested mood/duration.
 */

export interface PickMusicInput {
  /** Free-form mood description from the script. Tokenized and
   *  matched against track tags (Jaccard similarity). */
  mood: string;
  /** Target duration in seconds. The composite worker will trim/loop
   *  to fit the voice; this is a hint to prefer tracks of similar
   *  length when the library has multiple matches. */
  desiredDurationSec: number;
  context: CallContext;
}

export interface PickMusicOutput {
  /** Filesystem path of the chosen track. The composite worker reads
   *  this directly (skipping the storage layer — music is cheap to
   *  re-read each render). */
  trackPath: string;
  trackTitle: string;
  trackLicense: string;
  durationSec: number;
}

export interface MusicProvider extends Adapter {
  readonly capability: 'music';
  pickTrack(input: PickMusicInput): Promise<ProviderResult<PickMusicOutput>>;
}
