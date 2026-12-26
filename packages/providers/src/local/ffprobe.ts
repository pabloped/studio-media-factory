import { spawn } from 'node:child_process';

/**
 * The real length of an audio or video file, in seconds, as ffprobe reads
 * it. Best effort: it gives `null` when ffprobe is not installed, when the
 * file cannot be read or when it has no length, and the caller falls back
 * on what it knows.
 */
export function probeDurationSec(path: string, binary = 'ffprobe'): Promise<number | null> {
  return new Promise((resolve) => {
    const proc = spawn(
      binary,
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        path,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let out = '';
    proc.stdout.on('data', (d: Buffer) => {
      out += d.toString();
    });
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => {
      if (code !== 0) return resolve(null);
      const n = parseFloat(out.trim());
      resolve(Number.isFinite(n) && n > 0 ? n : null);
    });
  });
}

/** The ffprobe that comes with an ffmpeg binary: the same folder, the other name. */
export function ffprobeFor(ffmpegBinary: string): string {
  return /ffmpeg(\.exe)?$/.test(ffmpegBinary)
    ? ffmpegBinary.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1')
    : 'ffprobe';
}
