import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Timeline, TimelineClip } from '../capabilities/editing.js';
import { FfmpegEditingProvider } from './ffmpeg-editing.js';

// These tests run the real ffmpeg on three small images and one second and a
// half of sound. Without ffmpeg on the machine they are skipped.
const hasFfmpeg =
  spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;

type Transition = NonNullable<TimelineClip['transitionIn']>;
type Motion = NonNullable<TimelineClip['motion']>;

describe.skipIf(!hasFfmpeg)('FfmpegEditingProvider, with the real ffmpeg', () => {
  let dir: string;
  let images: string[];
  let audio: string;
  let provider: FfmpegEditingProvider;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'smf-ffmpeg-'));
    images = ['red', 'green', 'blue'].map((color) => {
      const path = join(dir, `${color}.png`);
      spawnSync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=${color}:s=320x180`,
        '-frames:v',
        '1',
        path,
      ]);
      return path;
    });
    audio = join(dir, 'voice.wav');
    spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2.5', audio]);
    provider = new FfmpegEditingProvider({
      workingDir: dir,
      videoCodec: 'libx264',
      preset: 'ultrafast',
    });
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** A timeline of three scenes of one second each. */
  function timeline(transitions: Transition[], motions: Motion[]): Timeline {
    return {
      width: 180,
      height: 320,
      fps: 30,
      overlays: [],
      audioTracks: [{ sourcePath: audio, volume: 1 }],
      clips: images.map((sourcePath, i) => ({
        sourcePath,
        type: 'image' as const,
        startMs: i * 1000,
        endMs: (i + 1) * 1000,
        transitionIn: transitions[i] as Transition,
        motion: motions[i] as Motion,
      })),
    };
  }

  /** Make the video and give back the length of its picture, in seconds. */
  async function videoSeconds(transitions: Transition[], motions: Motion[]): Promise<number> {
    const result = await provider.composite({
      timeline: timeline(transitions, motions),
      context: {
        tenantId: 't_test',
        pipelineRunId: `r_${transitions.join('')}_${motions.join('')}`,
      },
    });
    const path = result.data.storagePath.replace('file://', '');
    expect(statSync(path).size, 'the file has content').toBeGreaterThan(1000);
    const probe = spawnSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=duration',
        '-of',
        'csv=p=0',
        path,
      ],
      { encoding: 'utf8' },
    );
    return Number(probe.stdout.trim());
  }

  const MOVING: Motion[] = ['zoom-in', 'pan-right', 'zoom-out'];
  const STILL: Motion[] = ['static', 'static', 'static'];
  const MIXED: Motion[] = ['zoom-in', 'static', 'pan-left'];

  // Every way three scenes can be joined. A fade after a cut is the one that
  // failed: the agent wrote it, and ffmpeg refused it at every retry.
  const JOINS: Transition[][] = [
    ['cut', 'cut', 'cut'],
    ['cut', 'fade', 'fade'],
    ['cut', 'cut', 'fade'],
    ['cut', 'fade', 'cut'],
    ['fade', 'cut', 'fade'],
  ];

  for (const transitions of JOINS) {
    for (const [name, motions] of [
      ['motion', MOVING],
      ['still images', STILL],
      ['motion and still images', MIXED],
    ] as const) {
      it(`joins ${transitions.join(' → ')} with ${name}`, async () => {
        const seconds = await videoSeconds(transitions, [...motions]);
        // Three seconds of scenes, less half a second for each fade, and no
        // longer than that. The sound is 2.5 seconds, so it can end there.
        expect(seconds).toBeGreaterThan(1.5);
        expect(seconds).toBeLessThan(3.3);
      }, 60_000);
    }
  }
});

describe.skipIf(!hasFfmpeg)('FfmpegEditingProvider: the length it reports', () => {
  let dir: string;
  let provider: FfmpegEditingProvider;
  const image = (color: string): string => {
    const path = join(dir, `${color}.png`);
    spawnSync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=${color}:s=320x180`,
      '-frames:v',
      '1',
      path,
    ]);
    return path;
  };
  const sound = (seconds: number): string => {
    const path = join(dir, `voice-${seconds}.wav`);
    spawnSync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${seconds}`,
      path,
    ]);
    return path;
  };
  const realMs = (storagePath: string): number => {
    const probe = spawnSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        storagePath.replace('file://', ''),
      ],
      { encoding: 'utf8' },
    );
    return Math.round(Number(probe.stdout.trim()) * 1000);
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'smf-ffmpeg-len-'));
    provider = new FfmpegEditingProvider({
      workingDir: dir,
      videoCodec: 'libx264',
      preset: 'ultrafast',
    });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is the length of the file, not of the scenes, when the narration ends first', async () => {
    // Three scenes of 4 seconds and 3 seconds of sound: the video ends with
    // the sound. The app used to store 12 seconds for it.
    const result = await provider.composite({
      timeline: {
        width: 180,
        height: 320,
        fps: 30,
        overlays: [],
        audioTracks: [{ sourcePath: sound(3), volume: 1 }],
        clips: ['red', 'green', 'blue'].map((color, i) => ({
          sourcePath: image(color),
          type: 'image' as const,
          startMs: i * 4000,
          endMs: (i + 1) * 4000,
          transitionIn: 'cut' as const,
        })),
      },
      context: { tenantId: 't_test', pipelineRunId: 'r_short_sound' },
    });
    expect(result.data.durationMs).toBe(realMs(result.data.storagePath));
    expect(result.data.durationMs).toBeLessThan(6000);
    expect(result.data.durationMs).toBeGreaterThan(2500);
  }, 60_000);

  it('is the length of the file for a video of one image, which has none in its timeline', async () => {
    // One image with its sound: the timeline says 8 seconds whatever the sound is.
    const result = await provider.composite({
      timeline: {
        width: 180,
        height: 320,
        fps: 30,
        overlays: [],
        audioTracks: [{ sourcePath: sound(2), volume: 1 }],
        clips: [{ sourcePath: image('red'), type: 'image', startMs: 0, endMs: 8000 }],
      },
      context: { tenantId: 't_test', pipelineRunId: 'r_one_image' },
    });
    expect(result.data.durationMs).toBe(realMs(result.data.storagePath));
    expect(result.data.durationMs).toBeLessThan(4000);
  }, 60_000);
});

describe('FfmpegEditingProvider', () => {
  it('gives every clip the same frame rate and timebase before it joins them', () => {
    const provider = new FfmpegEditingProvider({ workingDir: tmpdir() });
    const build = (
      provider as unknown as {
        buildMultiClipArgs: (
          clips: TimelineClip[],
          audio: Timeline['audioTracks'],
          width: number,
          height: number,
          fps: number,
          out: string,
        ) => string[];
      }
    ).buildMultiClipArgs.bind(provider);
    const clips: TimelineClip[] = [
      { sourcePath: 'a.png', type: 'image', startMs: 0, endMs: 1000, motion: 'zoom-in' },
      { sourcePath: 'b.png', type: 'image', startMs: 1000, endMs: 2000, transitionIn: 'cut' },
      { sourcePath: 'c.png', type: 'image', startMs: 2000, endMs: 3000, transitionIn: 'fade' },
    ];
    const args = build(clips, [], 180, 320, 30, 'out.mp4');
    const graph = args[args.indexOf('-filter_complex') + 1] as string;
    for (const label of ['[v0]', '[v1]', '[v2]']) {
      expect(graph, label).toContain(`,fps=30,settb=AVTB${label}`);
    }
    // A fade after a cut: the cut is a concat, and the fade takes its output.
    expect(graph).toContain('[v0][v1]concat=n=2:v=1:a=0[vx1]');
    expect(graph).toContain('[vx1][v2]xfade=transition=fade');
  });
});
