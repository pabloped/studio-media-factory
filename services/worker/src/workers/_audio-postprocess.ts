import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Run a "broadcast mastering" ffmpeg pipeline over the raw voice
 * bytes. Produces a higher-perceived-quality WAV that's normalized to
 * -16 LUFS (broadcast standard), gently compressed so quiet syllables
 * lift up to match loud ones, and slightly boosted in the 8 kHz
 * "presence" band so consonants pop a bit more.
 *
 * The chain:
 *   loudnorm=I=-16:TP=-1.5:LRA=11
 *     - integrated loudness target -16 LUFS
 *     - true peak ceiling -1.5 dB (no clipping on any lossy re-encode)
 *     - loudness range tolerance 11 (relaxed; keep dynamics)
 *   acompressor=threshold=-18dB:ratio=3:attack=5:release=50
 *     - tame anything above -18 dB by 3:1
 *     - 5 ms attack, 50 ms release (transparent on speech)
 *   equalizer=f=8000:width_type=h:width=2000:g=2
 *     - +2 dB at 8 kHz (high-shelf-ish), width 2 kHz
 *     - subtle "presence" lift
 *
 * Failures are non-fatal — return the raw bytes if anything goes wrong.
 * We never want to block a render on a polish step.
 */
export async function postprocessVoiceWav(
  rawWav: Buffer,
  opts: { binary?: string; logger?: { warn: (...args: unknown[]) => void } } = {},
): Promise<Buffer> {
  const binary = opts.binary ?? 'ffmpeg';
  const dir = await mkdtemp(join(tmpdir(), 'aivg-voice-post-'));
  const inPath = join(dir, 'in.wav');
  const outPath = join(dir, 'out.wav');
  try {
    await writeFile(inPath, rawWav);
    await runFfmpeg(binary, [
      '-y',
      '-loglevel', 'error',
      '-i', inPath,
      '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,acompressor=threshold=-18dB:ratio=3:attack=5:release=50,equalizer=f=8000:width_type=h:width=2000:g=2',
      '-ar', '24000',
      '-ac', '1',
      '-c:a', 'pcm_s16le',
      outPath,
    ]);
    return await readFile(outPath);
  } catch (err) {
    opts.logger?.warn(
      { err: err instanceof Error ? err.message : 'unknown' },
      'voice postprocess failed, falling back to raw bytes',
    );
    return rawWav;
  } finally {
    // Best-effort cleanup; don't crash the worker on rmtree errors.
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function runFfmpeg(binary: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`ffmpeg postprocess exceeded 60s`));
    }, 60_000);
    let stderr = '';
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(0, 300)}`));
    });
  });
}
