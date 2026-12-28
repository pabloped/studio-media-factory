/**
 * Where in the narration a shot starts.
 *
 * The narration of a script is its hook, then its beats, then its closing
 * line. A shot may name the part it starts with: `"hook"`, `"beat:2"` (the
 * second beat) or `"cta"`. The editing stage then shows the shot when that
 * part begins in the recorded narration, whatever pace the voice read at,
 * and the duration written on the shot is only an estimate.
 */
export const SHOT_ANCHOR_PATTERN = /^(hook|cta|beat:[1-9][0-9]*)$/;

/**
 * The position of a part in the narration: 0 for the hook, `n` for beat `n`,
 * and one past the last beat for the closing line. Nothing for a text that
 * names no part, or a beat the script does not have.
 */
export function narrationPartIndex(startsAt: string, beatCount: number): number | undefined {
  if (startsAt === 'hook') return 0;
  if (startsAt === 'cta') return beatCount + 1;
  const match = /^beat:([1-9][0-9]*)$/.exec(startsAt);
  if (!match) return undefined;
  const beat = Number(match[1]);
  return beat <= beatCount ? beat : undefined;
}

/**
 * What is wrong with the `startsAt` of the shots of a script, as a sentence
 * for whoever wrote it, or nothing when they can be used. No shot having one
 * is fine: the shots then last what their `durationSec` says.
 */
export function shotAnchorProblem(structure: {
  beats: readonly string[];
  shots?: ReadonlyArray<{ order: number; startsAt?: string | undefined }> | undefined;
}): string | undefined {
  const shots = [...(structure.shots ?? [])].sort((a, b) => a.order - b.order);
  const anchored = shots.filter((shot) => shot.startsAt !== undefined);
  if (anchored.length === 0) return undefined;
  if (anchored.length < shots.length) {
    return `Give "startsAt" to every shot or to none: ${anchored.length} of ${shots.length} shots have it.`;
  }

  let previous = -1;
  let previousText = '';
  for (const [position, shot] of shots.entries()) {
    const startsAt = shot.startsAt as string;
    const index = narrationPartIndex(startsAt, structure.beats.length);
    if (index === undefined) {
      return `Shot ${shot.order} starts at "${startsAt}", and the script has ${structure.beats.length} beats. Use "hook", "beat:1" to "beat:${structure.beats.length}", or "cta".`;
    }
    if (position === 0 && index !== 0) {
      return `The first shot must start at "hook", where the narration begins. It starts at "${startsAt}".`;
    }
    if (index <= previous) {
      return `Shot ${shot.order} starts at "${startsAt}", which is not after "${previousText}", where the shot before it starts.`;
    }
    previous = index;
    previousText = startsAt;
  }
  return undefined;
}
