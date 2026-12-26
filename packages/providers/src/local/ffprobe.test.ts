import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ffprobeFor, probeDurationSec } from './ffprobe.js';

const hasFfmpeg = spawnSync('ffprobe', ['-version']).status === 0;

describe('probeDurationSec', () => {
  it('gives nothing when the program is not installed', async () => {
    expect(await probeDurationSec('any.mp4', 'no-such-ffprobe-binary')).toBeNull();
  });

  it.skipIf(!hasFfmpeg)('gives nothing for a file that is missing or is not media', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smf-probe-'));
    try {
      const empty = join(dir, 'empty.mp4');
      writeFileSync(empty, '');
      expect(await probeDurationSec(join(dir, 'missing.mp4'))).toBeNull();
      expect(await probeDurationSec(empty)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!hasFfmpeg)('reads the length of a sound', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smf-probe-'));
    try {
      const wav = join(dir, 'two.wav');
      spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', wav]);
      expect(await probeDurationSec(wav)).toBeCloseTo(2, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('ffprobeFor', () => {
  it('names the ffprobe next to the ffmpeg that is used', () => {
    expect(ffprobeFor('ffmpeg')).toBe('ffprobe');
    expect(ffprobeFor('/opt/tools/bin/ffmpeg')).toBe('/opt/tools/bin/ffprobe');
    expect(ffprobeFor('C:\\tools\\ffmpeg.exe')).toBe('C:\\tools\\ffprobe.exe');
  });

  it('falls back on the one on the path for a binary with another name', () => {
    expect(ffprobeFor('/usr/local/bin/my-encoder')).toBe('ffprobe');
  });
});
