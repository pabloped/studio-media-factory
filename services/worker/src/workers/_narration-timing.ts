/**
 * How long a narration is, and how the scenes of a video fit it.
 *
 * The voice decides how long a video is: the narrator reads the whole text,
 * and nothing in the app makes it read faster or slower. These two functions
 * keep the rest in step with it. One tells the script prompt how much text
 * fits in the length that was asked for. The other fits the scenes to the
 * narration that was really recorded.
 */

/**
 * Words the cloned voice reads in a second. Measured on the local XTTS voice:
 * between 130 and 150 words a minute, so 140 is the middle.
 */
export const NARRATION_WORDS_PER_SEC = 140 / 60;

/** Words kept for the opening and the closing sentence. */
const HOOK_AND_CTA_WORDS = 25;
/**
 * Words in a beat. The local model writes sentences of 10 to 11 words also
 * when it is asked for longer ones, and keeps to the number of beats: asked
 * for 3 beats of 15 words it wrote 52 words where 70 fit. So the budget is
 * given as more beats of the length the model writes.
 */
const WORDS_PER_BEAT = 11;
const MIN_BEATS = 3;
/** The script worker keeps at most this many beats of a short script. */
export const MAX_BEATS_SHORT = 5;
/** And at most this many of a long one. */
export const MAX_BEATS_LONG = 25;

export interface NarrationBudget {
  /** Words of the whole narration: hook, beats and closing sentence. */
  wordBudget: number;
  beatCount: number;
  wordsPerBeat: number;
}

/**
 * How much text fits in a narration of `durationSec` seconds.
 *
 * A model that is asked for "a script of 60 seconds" does not count words.
 * It is told the number of beats and the words in each one instead, which
 * are figures it can follow. `maxBeats` is how many beats the script worker
 * keeps: past that, each beat gets longer.
 */
export function narrationBudget(durationSec: number, maxBeats: number): NarrationBudget {
  const wordBudget = Math.max(40, Math.round((durationSec * NARRATION_WORDS_PER_SEC) / 5) * 5);
  const forBeats = Math.max(MIN_BEATS * 5, wordBudget - HOOK_AND_CTA_WORDS);
  const beatCount = Math.max(MIN_BEATS, Math.min(maxBeats, Math.round(forBeats / WORDS_PER_BEAT)));
  const wordsPerBeat = Math.max(5, Math.round(forBeats / beatCount));
  return { wordBudget, beatCount, wordsPerBeat };
}

/** A narration may be this much longer than its budget before it is cut. */
const OVER_BUDGET = 1.15;

const countWords = (text: string): number => text.split(/\s+/).filter((w) => w.length > 0).length;

/**
 * Keep a narration near its budget of words.
 *
 * A small model keeps to the number of beats it is asked for and not to
 * their length, so a script can come out a third longer than what fits.
 * When the narration is over the budget by more than 15 %, beats are taken
 * from the end until it fits. The hook and the closing sentence stay, and so
 * does one beat at least. A narration that is too short is left as it is.
 */
export function trimToBudget(
  narration: { hook: string; beats: string[]; cta: string },
  wordBudget: number,
): { beats: string[]; dropped: number } {
  const limit = wordBudget * OVER_BUDGET;
  const fixed = countWords(narration.hook) + countWords(narration.cta);
  const beats = [...narration.beats];
  let words = fixed + beats.reduce((sum, beat) => sum + countWords(beat), 0);
  while (words > limit && beats.length > 1) {
    words -= countWords(beats.pop() as string);
  }
  return { beats, dropped: narration.beats.length - beats.length };
}

export interface SceneTiming {
  durationMs: number;
  /** The scene comes in with a fade, which overlaps the scene before it. */
  fadeIn: boolean;
}

export interface FittedScenes {
  durationsMs: number[];
  /** 'kept' when the durations of the script are used as they are. */
  change: 'kept' | 'lengthened' | 'shortened';
}

/** Images go on for this long after the last word, so the end is not abrupt. */
const TAIL_MS = 200;
/** A scene that would be on screen for less than this counts as not shown. */
const MIN_VISIBLE_MS = 1_000;

/**
 * Fit the scenes of a video to its narration.
 *
 * The video is cut where the shorter of the two ends, so:
 *
 *  - Narration longer than the scenes: the last sentences would be lost.
 *    Every scene is lengthened in the same proportion.
 *  - Narration shorter, and it ends while the last scene is on screen: the
 *    durations are kept. A script written by hand times each scene to its
 *    sentence and leaves the last one long on purpose.
 *  - Narration so much shorter that the last scene would not be shown: every
 *    scene is shortened in the same proportion, so that all of them appear.
 *
 * `fadeMs` is how much a fade overlaps two scenes: each one takes that much
 * from the total.
 */
export function fitScenesToNarration(
  scenes: SceneTiming[],
  narrationMs: number | undefined,
  fadeMs: number,
): FittedScenes {
  const durationsMs = scenes.map((s) => s.durationMs);
  const kept: FittedScenes = { durationsMs, change: 'kept' };
  if (scenes.length === 0) return kept;
  if (narrationMs === undefined || !Number.isFinite(narrationMs) || narrationMs <= 0) return kept;

  const sumMs = durationsMs.reduce((a, b) => a + b, 0);
  if (sumMs <= 0) return kept;
  const overlapMs = scenes.slice(1).filter((s) => s.fadeIn).length * fadeMs;
  const visibleMs = sumMs - overlapMs;
  const lastStartsAtMs = visibleMs - (durationsMs[durationsMs.length - 1] as number);

  const tooShort = narrationMs > visibleMs;
  const lastSceneShown = narrationMs >= lastStartsAtMs + MIN_VISIBLE_MS;
  if (!tooShort && lastSceneShown) return kept;

  // visible = factor * sum - overlap, and it has to be narration + tail.
  const factor = (narrationMs + TAIL_MS + overlapMs) / sumMs;
  const fitted = durationsMs.map((d) => Math.round(d * factor));
  // Rounding leaves a few milliseconds over or under: the last scene takes them.
  const drift = Math.round(sumMs * factor) - fitted.reduce((a, b) => a + b, 0);
  fitted[fitted.length - 1] = (fitted[fitted.length - 1] as number) + drift;

  return { durationsMs: fitted, change: tooShort ? 'lengthened' : 'shortened' };
}
