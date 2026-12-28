import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { TransientError, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  CompositeInput,
  CompositeOutput,
  EditingProvider,
  TimelineClip,
} from '../capabilities/editing.js';
import { FADE_TRANSITION_MS } from '../capabilities/editing.js';
import { ffprobeFor, probeDurationSec } from './ffprobe.js';

export interface FfmpegEditingProviderOptions {
  binary?: string;
  workingDir: string;
  logger?: Logger;
  /**
   * H.264 encoder. Defaults to 'auto' which probes ffmpeg at first use
   * and picks `h264_nvenc` if available, falling back to `libx264`.
   * NVENC on a modern NVIDIA GPU is 5-10× faster than libx264 on CPU
   * and frees the CPU for the filter chain. Override explicitly with
   *   FFMPEG_VIDEO_CODEC=h264_nvenc | libx264 | h264_qsv | ...
   */
  videoCodec?: string;
  /**
   * Encoder preset. Meaning depends on codec:
   *   - libx264: ultrafast | superfast | veryfast | faster | fast | medium | slow | slower
   *   - nvenc:   p1 (fastest) | p2 | p3 | p4 (default balanced) | p5 | p6 | p7 (slowest)
   * Default picks codec-appropriate fast preset:
   *   - nvenc → p4 (good speed/quality balance)
   *   - libx264 → fast (much quicker than 'medium' default with minor quality cost)
   */
  preset?: string;
  /**
   * ffmpeg -threads value. 0 = auto (recommended). Override only when
   * you want to cap CPU usage for parallel jobs.
   */
  threads?: number;
  /**
   * Quality target. For libx264 it's CRF (lower = better, 18-28 range).
   * For NVENC it's CQ (similar range). Default 23 = visually lossless
   * for typical YouTube content while keeping the file small.
   */
  quality?: number;
}

/**
 * Local ffmpeg compositor. Handles the simple case of a single base
 * video/image with an audio track and an optional burned-in subtitle file. The
 * timeline JSON is also written next to the output so the result is fully
 * reproducible from disk.
 *
 * For Phase 6 this proves the "local generation as a first-class provider"
 * principle without requiring a remote rendering service.
 */
export class FfmpegEditingProvider implements EditingProvider {
  readonly capability = 'editing' as const;
  readonly vendor = 'local-ffmpeg';
  private readonly binary: string;
  private readonly workingDir: string;
  private readonly logger?: Logger;
  private readonly videoCodecPreference: string;
  private readonly presetOverride: string | undefined;
  private readonly threads: number;
  private readonly quality: number;
  /** Memoized result of the NVENC probe; null until first probed. */
  private resolvedVideoCodec: string | null = null;

  constructor(options: FfmpegEditingProviderOptions) {
    this.binary = options.binary ?? 'ffmpeg';
    this.workingDir = options.workingDir;
    if (options.logger) this.logger = options.logger;
    this.videoCodecPreference = options.videoCodec ?? 'auto';
    if (options.preset !== undefined) this.presetOverride = options.preset;
    this.threads = options.threads ?? 0;
    this.quality = options.quality ?? 23;
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['ffmpeg-local'],
      maxConcurrent: 1,
      notes: 'Local ffmpeg-based compositor. Falls back to mock when binary is missing.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      await this.run([this.binary, '-version'], 5_000);
      return { healthy: true, checkedAt: new Date().toISOString() };
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async composite(input: CompositeInput): Promise<ProviderResult<CompositeOutput>> {
    const startedAt = Date.now();
    const baseDir = join(
      this.workingDir,
      input.context.tenantId,
      input.context.pipelineRunId ?? 'unscoped',
    );
    await mkdir(baseDir, { recursive: true });
    const outputPath = join(baseDir, `composite-${Date.now()}.mp4`);
    await writeFile(`${outputPath}.timeline.json`, JSON.stringify(input.timeline, null, 2));

    const visualClips = input.timeline.clips.filter(
      (c) => c.type === 'video' || c.type === 'image',
    );
    const audio = input.timeline.audioTracks[0];

    if (visualClips.length === 0) {
      // No actual asset — emit an empty mp4 so downstream stages stay happy.
      await writeFile(outputPath, Buffer.alloc(0));
      return this.result(outputPath, startedAt, durationOf(input.timeline));
    }

    // Resolve codec ONCE per process. NVENC probe takes ~150ms but the
    // result never changes during this binary's lifetime.
    if (this.resolvedVideoCodec === null) {
      this.resolvedVideoCodec = await this.resolveVideoCodec();
      this.logger?.info(
        { codec: this.resolvedVideoCodec, preference: this.videoCodecPreference },
        'ffmpeg: video codec resolved',
      );
    }

    // Multi-clip path activates when there are multiple visual clips,
    // OR when a single clip needs Ken Burns motion or there are multiple
    // audio tracks (music mix). Single-clip-no-motion-no-music keeps
    // the legacy fast path.
    const needsMultiPath =
      visualClips.length > 1 ||
      (visualClips[0]?.motion !== undefined && visualClips[0].motion !== 'static') ||
      input.timeline.audioTracks.length > 1;

    const args = needsMultiPath
      ? this.buildMultiClipArgs(
          await this.withSupportedTransitions(visualClips),
          input.timeline.audioTracks,
          input.timeline.width,
          input.timeline.height,
          input.timeline.fps,
          outputPath,
        )
      : this.buildSingleClipArgs(
          visualClips[0]!,
          audio,
          input.timeline.width,
          input.timeline.height,
          input.timeline.fps,
          outputPath,
        );

    try {
      await this.run([this.binary, ...args], 600_000);
    } catch (error: unknown) {
      throw error instanceof Error
        ? new TransientError(`ffmpeg failed: ${error.message}`, { cause: error })
        : new TransientError('ffmpeg failed');
    }

    // The length of the file, as it came out. The video ends with the
    // narration, so it is often shorter than its scenes add up to, and a
    // video of one image has no length in its timeline at all. The planned
    // length stands in when ffprobe is not there to measure.
    const realSec = await probeDurationSec(outputPath, ffprobeFor(this.binary));
    const durationMs = realSec !== null ? Math.round(realSec * 1000) : durationOf(input.timeline);
    return this.result(outputPath, startedAt, durationMs);
  }

  /**
   * Build the original single-clip ffmpeg invocation (image|video + one
   * audio track). Unchanged behavior for legacy short-form composites.
   */
  private buildSingleClipArgs(
    baseClip: { sourcePath: string; type: 'video' | 'image' | 'audio'; startMs: number; endMs: number },
    audio: { sourcePath: string } | undefined,
    width: number,
    height: number,
    fps: number,
    outputPath: string,
  ): string[] {
    const args: string[] = ['-y'];
    if (baseClip.type === 'image') args.push('-loop', '1');
    args.push('-i', baseClip.sourcePath);
    if (audio) args.push('-i', audio.sourcePath);
    args.push(...this.encoderArgs());
    args.push('-pix_fmt', 'yuv420p', '-r', String(fps));
    if (audio) args.push('-c:a', 'aac', '-shortest');
    args.push('-vf', `scale=${width}:${height}`);
    args.push(outputPath);
    return args;
  }

  /**
   * Build a multi-clip ffmpeg invocation with optional Ken Burns motion
   * per clip and xfade transitions between clips. Each input goes
   * through a per-clip filter chain that:
   *   1. Scales to the target frame (cover with crop, no letterbox).
   *   2. Applies the requested motion via `zoompan`.
   *
   * Then either:
   *   - All clips have `transitionIn: 'cut'` (or unset) → use the fast
   *     `concat` filter.
   *   - Any clip has `transitionIn: 'fade'` → chain `xfade` filters
   *     with 0.5 s overlap between adjacent clips.
   *
   * Audio tracks (multiple supported) are mixed together via `amix`
   * with weights from each track's `volume`. Track 0 is the primary
   * (voice) at full volume; subsequent tracks are background (music).
   */
  private buildMultiClipArgs(
    clips: TimelineClip[],
    audioTracks: { sourcePath: string; volume: number }[],
    width: number,
    height: number,
    fps: number,
    outputPath: string,
  ): string[] {
    const args: string[] = ['-y'];
    const fadeDur = FADE_TRANSITION_MS / 1000;

    // Per-clip durations (seconds) — needed both for `-t` flags and
    // for computing xfade `offset`s in the chain.
    const durs: number[] = clips.map((c) =>
      Math.max(fadeDur + 0.1, (c.endMs - c.startMs) / 1000),
    );

    // Inputs: one per clip. Static images need `-loop 1 -t <dur>`; videos
    // play their native duration (TODO: trim if longer than dur).
    // Images with motion go in as a single frame: zoompan emits `d` frames
    // per INPUT frame, so looping them would stretch a 3 s shot to minutes.
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i]!;
      const hasMotion = (clip.motion ?? 'static') !== 'static';
      if (clip.type === 'image' && !hasMotion) {
        args.push('-loop', '1', '-t', durs[i]!.toFixed(2), '-i', clip.sourcePath);
      } else {
        args.push('-i', clip.sourcePath);
      }
    }
    for (const a of audioTracks) args.push('-i', a.sourcePath);

    // ---- Per-clip video chain: scale + motion ----
    const perClipParts: string[] = [];
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i]!;
      const motionFilter = this.motionToFilter(
        clip.motion ?? 'static',
        durs[i]!,
        width,
        height,
        fps,
      );
      // The cover-scale + crop + motion all in one chain. setsar=1 so
      // concat/xfade don't choke on aspect mismatches.
      //
      // Every clip ends with the same frame rate and the same timebase.
      // xfade refuses two inputs that differ in either one: a still image
      // comes in at 25 frames a second and a clip with motion at `fps`, and
      // the output of concat has another timebase than a clip, so a fade
      // after a cut failed with "timebase do not match".
      perClipParts.push(
        `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1${motionFilter},fps=${fps},settb=AVTB[v${i}]`,
      );
    }

    // ---- Combine clips: concat (all cuts) or xfade chain (any fades) ----
    const anyFade = clips.some((c) => c.transitionIn === 'fade');
    let combineFilter: string;
    let videoOutLabel: string;
    if (!anyFade || clips.length === 1) {
      // Fast path: plain concat. Equivalent behavior to before.
      const refs = clips.map((_, i) => `[v${i}]`).join('');
      combineFilter = `${refs}concat=n=${clips.length}:v=1:a=0[outv]`;
      videoOutLabel = '[outv]';
    } else {
      // xfade chain. xfade always overlaps the LAST `fadeDur` seconds
      // of the previous output with the FIRST `fadeDur` seconds of the
      // next clip. We compute `offset` cumulatively. The final stream's
      // total duration = sum(durs) - fadeDur*(n-1) for adjacent fades,
      // or piecewise depending on which transitions are 'fade'.
      const parts: string[] = [];
      let prevLabel = 'v0';
      let cumulativeOffset = durs[0]!;
      for (let i = 1; i < clips.length; i++) {
        const clip = clips[i]!;
        const nextLabel = i === clips.length - 1 ? 'outv' : `vx${i}`;
        if (clip.transitionIn === 'fade') {
          // Overlap: start the next clip fadeDur before the previous one ends.
          const offset = Math.max(0, cumulativeOffset - fadeDur);
          parts.push(
            `[${prevLabel}][v${i}]xfade=transition=fade:duration=${fadeDur}:offset=${offset.toFixed(3)}[${nextLabel}]`,
          );
          // Total duration after this fade = offset + fadeDur + (durs[i] - fadeDur) = offset + durs[i].
          cumulativeOffset = offset + durs[i]!;
        } else {
          // Hard cut inside an xfade chain — use concat=2 to glue.
          parts.push(`[${prevLabel}][v${i}]concat=n=2:v=1:a=0[${nextLabel}]`);
          cumulativeOffset += durs[i]!;
        }
        prevLabel = nextLabel;
      }
      combineFilter = parts.join(';');
      videoOutLabel = '[outv]';
    }

    // ---- Audio mix: amix when multiple tracks; passthrough when one ----
    let audioFilter = '';
    let audioOutLabel: string | null = null;
    if (audioTracks.length === 1) {
      // Just map the single audio input directly — no filter needed.
      audioOutLabel = `${clips.length}:a`;
    } else if (audioTracks.length > 1) {
      const audioRefs = audioTracks
        .map((_, i) => `[${clips.length + i}:a]`)
        .join('');
      const weights = audioTracks.map((t) => t.volume.toFixed(3)).join(' ');
      audioFilter = `${audioRefs}amix=inputs=${audioTracks.length}:duration=first:weights='${weights}'[aout]`;
      audioOutLabel = '[aout]';
    }

    const filter = audioFilter
      ? `${perClipParts.join(';')};${combineFilter};${audioFilter}`
      : `${perClipParts.join(';')};${combineFilter}`;

    args.push('-filter_complex', filter);
    args.push('-map', videoOutLabel);
    if (audioOutLabel) args.push('-map', audioOutLabel);
    args.push(...this.encoderArgs());
    args.push('-pix_fmt', 'yuv420p', '-r', String(fps));
    if (audioOutLabel) args.push('-c:a', 'aac', '-shortest');
    args.push(outputPath);
    return args;
  }

  /**
   * Build the encoder argv fragment: codec + preset + quality + threads.
   * NVENC uses -cq (constant quality), libx264 uses -crf. Both take the
   * same scale (lower = better, ~23 is visually lossless for YouTube).
   */
  private encoderArgs(): string[] {
    const codec = this.resolvedVideoCodec ?? 'libx264';
    const args: string[] = ['-c:v', codec];
    if (codec === 'h264_nvenc' || codec === 'hevc_nvenc') {
      args.push('-preset', this.presetOverride ?? 'p4');
      args.push('-rc', 'vbr', '-cq', String(this.quality));
      // NVENC b-frames help compression; default 3 is fine.
      args.push('-b:v', '0');
    } else if (codec === 'h264_qsv') {
      args.push('-preset', this.presetOverride ?? 'fast');
      args.push('-global_quality', String(this.quality));
    } else {
      // libx264 / libx265 / fallback
      args.push('-preset', this.presetOverride ?? 'fast');
      args.push('-crf', String(this.quality));
      // Tune for content with no fast motion (stills + Ken Burns).
      args.push('-tune', 'stillimage');
    }
    args.push('-threads', String(this.threads));
    return args;
  }

  /**
   * Probe ffmpeg's encoder list and pick the best available codec
   * matching the user's preference. 'auto' prefers NVENC, then QSV,
   * then libx264. Explicit names are honored if present, else fall
   * back to libx264 (which is always present in any ffmpeg build).
   */
  private async resolveVideoCodec(): Promise<string> {
    const pref = this.videoCodecPreference;
    if (pref !== 'auto' && pref !== 'libx264') {
      // Trust explicit choice; encoderList probe is best-effort.
      try {
        const ok = await this.encoderAvailable(pref);
        if (ok) return pref;
        this.logger?.warn(
          { requested: pref },
          'ffmpeg: requested codec not present, falling back to libx264',
        );
      } catch {
        // probe failed — still try the requested codec; ffmpeg will error out clearly
        return pref;
      }
      return 'libx264';
    }
    if (pref === 'libx264') return 'libx264';
    // 'auto' — prefer NVENC, then QSV, then libx264.
    try {
      if (await this.encoderAvailable('h264_nvenc')) return 'h264_nvenc';
      if (await this.encoderAvailable('h264_qsv')) return 'h264_qsv';
    } catch {
      // ignore probe error
    }
    return 'libx264';
  }

  private async encoderAvailable(name: string): Promise<boolean> {
    return this.ffmpegLists('-encoders', name);
  }

  /**
   * `xfade` only exists in ffmpeg 4.3 or later (Ubuntu 20.04 ships 4.2).
   * Without it, fades become hard cuts instead of failing the whole render.
   */
  private async withSupportedTransitions(clips: TimelineClip[]): Promise<TimelineClip[]> {
    if (!clips.some((c) => c.transitionIn === 'fade')) return clips;
    if (await this.ffmpegLists('-filters', 'xfade')) return clips;
    this.logger?.warn({}, 'ffmpeg: no xfade filter (needs 4.3 or later), using hard cuts instead of fades');
    return clips.map((c) => (c.transitionIn === 'fade' ? { ...c, transitionIn: 'cut' as const } : c));
  }

  private async ffmpegLists(flag: '-encoders' | '-filters', name: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const proc = spawn(this.binary, ['-hide_banner', flag], {
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let out = '';
      proc.stdout.on('data', (d: Buffer) => {
        out += d.toString();
      });
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        resolve(false);
      }, 5000);
      proc.on('close', () => {
        clearTimeout(timer);
        resolve(new RegExp(`\\s${name}\\s`).test(out));
      });
      proc.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
  }

  /**
   * Map a `motion` enum to the ffmpeg `zoompan` filter snippet appended
   * to the per-clip chain. Returns empty string for 'static' (no motion).
   *
   * Frame budget = duration × fps; we drive zoom from 1.0 to ~1.05 over
   * those frames for zoom-in (or reverse for zoom-out). Pans hold zoom
   * at 1.1 (slight crop) and slide x/y across the frame.
   */
  private motionToFilter(
    motion: NonNullable<TimelineClip['motion']>,
    durSec: number,
    width: number,
    height: number,
    fps: number,
  ): string {
    if (motion === 'static') return '';
    const frames = Math.max(1, Math.round(durSec * fps));
    const size = `${width}x${height}`;
    switch (motion) {
      case 'zoom-in':
        // 1.00 → 1.05 over `frames`. step ≈ 0.05/frames.
        return `,zoompan=z='min(zoom+${(0.05 / frames).toFixed(6)},1.05)':d=${frames}:s=${size}:fps=${fps}`;
      case 'zoom-out':
        // Start at 1.05, ease back to 1.00.
        return `,zoompan=z='if(lte(zoom,1.0),1.05,zoom-${(0.05 / frames).toFixed(6)})':d=${frames}:s=${size}:fps=${fps}`;
      case 'pan-left':
        // Hold zoom at 1.1 (10% crop), slide x from right edge to center.
        return `,zoompan=z='1.1':x='if(eq(on,0),iw*0.05,x-iw*${(0.05 / frames).toFixed(6)})':y='ih*0.05':d=${frames}:s=${size}:fps=${fps}`;
      case 'pan-right':
        return `,zoompan=z='1.1':x='if(eq(on,0),0,x+iw*${(0.05 / frames).toFixed(6)})':y='ih*0.05':d=${frames}:s=${size}:fps=${fps}`;
      default:
        return '';
    }
  }

  private result(
    outputPath: string,
    startedAt: number,
    durationMs: number,
  ): ProviderResult<CompositeOutput> {
    return {
      data: {
        storagePath: `file://${outputPath}`,
        durationMs,
        format: 'mp4',
        model: 'ffmpeg-local',
      },
      telemetry: {
        vendor: this.vendor,
        model: 'ffmpeg-local',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: 1,
        outputUnits: 1,
        unitType: 'seconds',
      },
    };
  }

  private run(argv: string[], timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const [cmd, ...args] = argv;
      if (!cmd) return reject(new Error('empty command'));
      const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error(`process exceeded ${timeoutMs}ms`));
      }, timeoutMs);
      let stderr = '';
      proc.stderr.on('data', (d: Buffer) => {
        stderr += d.toString();
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          this.logger?.debug({ cmd, args }, 'ffmpeg ok');
          return resolve();
        }
        reject(new Error(`exit ${code}: ${stderr.slice(0, 500)}`));
      });
    });
  }
}

function durationOf(timeline: CompositeInput['timeline']): number {
  return timeline.clips.reduce((max, clip) => Math.max(max, clip.endMs), 0);
}

// silence eslint about unused dirname import in narrow build configs
void dirname;
