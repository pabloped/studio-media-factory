import { describe, expect, it } from 'vitest';
import {
  fitScenesToNarration,
  MAX_BEATS_LONG,
  MAX_BEATS_SHORT,
  narrationBudget,
} from './_narration-timing.js';

const FADE = 500;
const cut = (durationMs: number) => ({ durationMs, fadeIn: false });
const fade = (durationMs: number) => ({ durationMs, fadeIn: true });
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

describe('narrationBudget', () => {
  it('gives a minute about 140 words, as the voice reads them', () => {
    const budget = narrationBudget(60, MAX_BEATS_LONG);
    expect(budget.wordBudget).toBe(140);
    // Hook and closing sentence take about 25 words, the beats the rest.
    expect(budget.beatCount * budget.wordsPerBeat).toBeGreaterThanOrEqual(105);
    expect(budget.beatCount * budget.wordsPerBeat).toBeLessThanOrEqual(125);
  });

  it('asks for more beats when the video is longer', () => {
    expect(narrationBudget(180, MAX_BEATS_LONG).beatCount).toBeGreaterThan(
      narrationBudget(60, MAX_BEATS_LONG).beatCount,
    );
    expect(narrationBudget(180, MAX_BEATS_LONG).wordBudget).toBe(420);
  });

  it('never asks for more beats than the script worker keeps', () => {
    const budget = narrationBudget(1800, MAX_BEATS_LONG);
    expect(budget.beatCount).toBe(25);
    // The text still has to fill the time: each beat gets longer.
    expect(budget.beatCount * budget.wordsPerBeat).toBeGreaterThan(4000);
  });

  it('gives a short video of 30 seconds about 70 words in four beats', () => {
    // The old rule of thumb, 15 words every 5 seconds, gave 90 words: 39 seconds.
    const budget = narrationBudget(30, MAX_BEATS_SHORT);
    expect(budget.wordBudget).toBe(70);
    expect(budget.beatCount).toBe(4);
    expect(budget.wordsPerBeat).toBe(11);
  });

  it('asks for beats of the length the local model writes, 10 to 12 words', () => {
    // Asked for 6 beats of 19 words, the model wrote 6 of 11: 43 seconds for 60.
    const budget = narrationBudget(60, MAX_BEATS_LONG);
    expect(budget.beatCount).toBe(10);
    expect(budget.wordsPerBeat).toBe(12);
  });

  it('keeps a short script to five beats, and makes them longer instead', () => {
    const budget = narrationBudget(90, MAX_BEATS_SHORT);
    expect(budget.beatCount).toBe(5);
    expect(budget.beatCount * budget.wordsPerBeat).toBeGreaterThan(170);
  });

  it('still gives a very short video a hook, three beats and an ending', () => {
    const budget = narrationBudget(5, MAX_BEATS_LONG);
    expect(budget.beatCount).toBe(3);
    expect(budget.wordsPerBeat).toBeGreaterThanOrEqual(5);
  });
});

describe('fitScenesToNarration', () => {
  it('lengthens every scene in proportion when the narration is longer', () => {
    // The case that was found: 60 seconds of scenes, 129 of narration.
    const scenes = [cut(15_000), cut(8_000), cut(10_000), cut(27_000)];
    const fitted = fitScenesToNarration(scenes, 128_850, FADE);
    expect(fitted.change).toBe('lengthened');
    // The images cover the whole narration, and a moment more.
    expect(sum(fitted.durationsMs)).toBe(128_850 + 200);
    // Each scene keeps its share of the video.
    const factor = 129_050 / 60_000;
    fitted.durationsMs.forEach((d, i) => {
      expect(Math.abs(d - scenes[i]!.durationMs * factor)).toBeLessThanOrEqual(2);
    });
  });

  it('counts the half second that each fade takes from the total', () => {
    const scenes = [cut(10_000), fade(10_000), fade(10_000)];
    const fitted = fitScenesToNarration(scenes, 40_000, FADE);
    expect(fitted.change).toBe('lengthened');
    // Two fades overlap one second in all, so the scenes add up to one more.
    expect(sum(fitted.durationsMs) - 2 * FADE).toBe(40_000 + 200);
  });

  it('does not count a fade on the first scene, which has nothing before it', () => {
    const fitted = fitScenesToNarration([fade(10_000), cut(10_000)], 30_000, FADE);
    expect(sum(fitted.durationsMs)).toBe(30_200);
  });

  it('keeps the durations when the narration ends during the last scene', () => {
    // A script timed by hand: the last scene is left long on purpose.
    const scenes = [cut(8_000), cut(9_000), cut(18_000)];
    const fitted = fitScenesToNarration(scenes, 24_000, FADE);
    expect(fitted.change).toBe('kept');
    expect(fitted.durationsMs).toEqual([8_000, 9_000, 18_000]);
  });

  it('keeps the durations when both are exactly as long', () => {
    const fitted = fitScenesToNarration([cut(5_000), cut(5_000)], 10_000, FADE);
    expect(fitted.change).toBe('kept');
  });

  it('shortens every scene when the last one would not be shown', () => {
    // The narration ends at 20 s and the last scene starts at 30 s.
    const scenes = [cut(15_000), cut(15_000), cut(15_000)];
    const fitted = fitScenesToNarration(scenes, 20_000, FADE);
    expect(fitted.change).toBe('shortened');
    expect(sum(fitted.durationsMs)).toBe(20_200);
    expect(fitted.durationsMs.every((d) => d > 6_000)).toBe(true);
  });

  it('shortens as well when the last scene would only flash by', () => {
    // The last scene starts at 30 s and the narration ends half a second later.
    const scenes = [cut(15_000), cut(15_000), cut(15_000)];
    expect(fitScenesToNarration(scenes, 30_500, FADE).change).toBe('shortened');
    expect(fitScenesToNarration(scenes, 31_000, FADE).change).toBe('kept');
  });

  it('gives the milliseconds lost in rounding to the last scene', () => {
    const fitted = fitScenesToNarration([cut(3_333), cut(3_333), cut(3_334)], 17_777, FADE);
    expect(sum(fitted.durationsMs)).toBe(17_977);
  });

  it('keeps the durations when the length of the narration is not known', () => {
    const scenes = [cut(4_000), cut(4_000)];
    for (const narration of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const fitted = fitScenesToNarration(scenes, narration, FADE);
      expect(fitted.change, String(narration)).toBe('kept');
      expect(fitted.durationsMs).toEqual([4_000, 4_000]);
    }
  });

  it('has nothing to fit when there is no scene, or none has a length', () => {
    expect(fitScenesToNarration([], 10_000, FADE)).toEqual({ durationsMs: [], change: 'kept' });
    expect(fitScenesToNarration([cut(0), cut(0)], 10_000, FADE).change).toBe('kept');
  });

  it('does not change the list it was given', () => {
    const scenes = [cut(1_000), cut(1_000)];
    fitScenesToNarration(scenes, 10_000, FADE);
    expect(scenes).toEqual([cut(1_000), cut(1_000)]);
  });
});
