import { describe, expect, it } from 'vitest';
import { narrationPartIndex, shotAnchorProblem } from './shot-anchors.js';

describe('narrationPartIndex', () => {
  it('counts the hook, then the beats, then the closing line', () => {
    expect(narrationPartIndex('hook', 3)).toBe(0);
    expect(narrationPartIndex('beat:1', 3)).toBe(1);
    expect(narrationPartIndex('beat:3', 3)).toBe(3);
    expect(narrationPartIndex('cta', 3)).toBe(4);
  });

  it('gives nothing for a beat the script does not have, or a text that names no part', () => {
    for (const text of ['beat:4', 'beat:0', 'beat:', 'beat:two', 'Hook', 'intro', '', 'beat:1.5']) {
      expect(narrationPartIndex(text, 3), text).toBeUndefined();
    }
  });
});

describe('shotAnchorProblem', () => {
  const beats = ['one', 'two', 'three'];
  const shots = (...anchors: Array<string | undefined>) =>
    anchors.map((startsAt, order) => ({ order, ...(startsAt !== undefined && { startsAt }) }));

  it('has nothing to say when no shot names a part, or there are no shots', () => {
    expect(shotAnchorProblem({ beats })).toBeUndefined();
    expect(shotAnchorProblem({ beats, shots: [] })).toBeUndefined();
    expect(shotAnchorProblem({ beats, shots: shots(undefined, undefined) })).toBeUndefined();
  });

  it('accepts shots that start in order, from the hook on', () => {
    expect(shotAnchorProblem({ beats, shots: shots('hook', 'beat:2', 'cta') })).toBeUndefined();
    expect(shotAnchorProblem({ beats, shots: shots('hook') })).toBeUndefined();
  });

  it('reads the shots by their order, not by where they are in the list', () => {
    const outOfOrder = [
      { order: 1, startsAt: 'beat:2' },
      { order: 0, startsAt: 'hook' },
    ];
    expect(shotAnchorProblem({ beats, shots: outOfOrder })).toBeUndefined();
  });

  it('asks for every shot or none', () => {
    expect(shotAnchorProblem({ beats, shots: shots('hook', undefined, 'cta') })).toContain(
      '2 of 3 shots have it',
    );
  });

  it('asks the first shot to start at the hook', () => {
    expect(shotAnchorProblem({ beats, shots: shots('beat:1', 'beat:2') })).toContain(
      'The first shot must start at "hook"',
    );
  });

  it('refuses a beat the script does not have, and says which there are', () => {
    const problem = shotAnchorProblem({ beats, shots: shots('hook', 'beat:7') });
    expect(problem).toContain('Shot 1 starts at "beat:7"');
    expect(problem).toContain('"beat:1" to "beat:3"');
  });

  it('refuses a shot that does not start after the one before it', () => {
    expect(shotAnchorProblem({ beats, shots: shots('hook', 'beat:2', 'beat:2') })).toContain(
      'Shot 2 starts at "beat:2", which is not after "beat:2"',
    );
    expect(shotAnchorProblem({ beats, shots: shots('hook', 'cta', 'beat:1') })).toContain(
      'which is not after "cta"',
    );
  });
});
