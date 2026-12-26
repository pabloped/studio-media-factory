import { describe, expect, it } from 'vitest';
import { cleanScene, parseShortForm, shotsOfShortScript } from './script.js';

const idea = { title: 'Why small models matter', summary: 'What they do well.' };

describe('parseShortForm', () => {
  it('keeps the scene the model wrote for the image', () => {
    const parsed = parseShortForm(
      JSON.stringify({
        hook: 'A hook.',
        beats: ['One.', 'Two.'],
        cta: 'An ending.',
        imagePrompt: '  a server rack in a dark room, blue light  ',
      }),
      'en',
    );
    expect(parsed.imagePrompt).toBe('a server rack in a dark room, blue light');
    expect(parsed.beats).toEqual(['One.', 'Two.']);
  });

  it('accepts the other names a small model gives the scene', () => {
    for (const key of ['image_prompt', 'scene']) {
      const parsed = parseShortForm(
        JSON.stringify({ hook: 'h', beats: ['b'], cta: 'c', [key]: 'a desk by a window' }),
        'en',
      );
      expect(parsed.imagePrompt, key).toBe('a desk by a window');
    }
  });

  it('has no scene when the model wrote none, or wrote something that is not text', () => {
    for (const imagePrompt of [undefined, '', '   ', 42, ['a list'], null]) {
      const parsed = parseShortForm(
        JSON.stringify({ hook: 'h', beats: ['b'], cta: 'c', imagePrompt }),
        'en',
      );
      expect(parsed, JSON.stringify(imagePrompt)).not.toHaveProperty('imagePrompt');
    }
  });

  it('keeps five beats at most', () => {
    const parsed = parseShortForm(
      JSON.stringify({ hook: 'h', beats: ['1', '2', '3', '4', '5', '6', '7'], cta: 'c' }),
      'en',
    );
    expect(parsed.beats).toHaveLength(5);
  });
});

describe('shotsOfShortScript', () => {
  it('makes one shot of the scene the model wrote', () => {
    const shots = shotsOfShortScript(
      { imagePrompt: 'a server rack in a dark room' },
      { idea, durationTargetSec: 30 },
    );
    expect(shots).toEqual([
      { order: 0, imagePrompt: 'a server rack in a dark room', durationSec: 30 },
    ]);
  });

  it('gives no shots when there is no scene and the persona appears', () => {
    // The image is then the portrait of the persona, as it always was.
    expect(shotsOfShortScript({}, { idea, durationTargetSec: 30 })).toBeUndefined();
    expect(
      shotsOfShortScript({}, { idea, durationTargetSec: 30, useIdentity: true }),
    ).toBeUndefined();
  });

  it('uses the idea as the scene when there is none and the persona does not appear', () => {
    // A portrait with no reference photos would show a stranger.
    const shots = shotsOfShortScript({}, { idea, durationTargetSec: 30, useIdentity: false });
    expect(shots).toEqual([
      {
        order: 0,
        imagePrompt:
          'Why small models matter, objects and a place that stand for it, nobody in the frame',
        durationSec: 30,
      },
    ]);
    // The summary is in the first person, which an image model draws as a person.
    expect(shots?.[0]?.imagePrompt).not.toContain('What they do well');
  });

  it('prefers the scene of the model to the idea', () => {
    const shots = shotsOfShortScript(
      { imagePrompt: 'a circuit board' },
      { idea, durationTargetSec: 30, useIdentity: false },
    );
    expect(shots?.[0]?.imagePrompt).toBe('a circuit board');
  });

  it('keeps the shot within the 60 seconds a shot may last', () => {
    const long = shotsOfShortScript({ imagePrompt: 's' }, { idea, durationTargetSec: 300 });
    expect(long?.[0]?.durationSec).toBe(60);
  });
});

describe('cleanScene', () => {
  it('keeps a scene as one line', () => {
    expect(cleanScene('  a server rack in a dark room,\n  lit in blue from the side  ')).toBe(
      'a server rack in a dark room, lit in blue from the side',
    );
  });

  it('takes away the quotes and the label a model puts around it', () => {
    expect(cleanScene('"a small chip on a wooden desk"')).toBe('a small chip on a wooden desk');
    expect(cleanScene('Image prompt: a small chip on a wooden desk')).toBe(
      'a small chip on a wooden desk',
    );
    expect(cleanScene('Scene - a small chip on a wooden desk')).toBe(
      'a small chip on a wooden desk',
    );
  });

  it('does not take a few words, or nothing, for a scene', () => {
    for (const raw of ['', '   ', 'OK', 'a desk', '""']) {
      expect(cleanScene(raw), JSON.stringify(raw)).toBeUndefined();
    }
  });

  it('cuts a text that is too long to be a prompt', () => {
    expect(cleanScene('word '.repeat(300))?.length).toBe(400);
  });
});
