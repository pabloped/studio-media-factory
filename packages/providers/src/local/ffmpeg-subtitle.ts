import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  RenderSubtitlesInput,
  RenderSubtitlesOutput,
  SubtitleProvider,
  TranscribeInput,
  TranscribeOutput,
  TranscriptCue,
} from '../capabilities/subtitle.js';

export interface FfmpegSubtitleProviderOptions {
  binary?: string;
  workingDir: string;
  /**
   * Path to a TrueType font file the `subtitles` filter can read for
   * styling. Defaults to DejaVu Sans (present on most Linux/Debian
   * images and the ffmpeg base). If the file doesn't exist, ffmpeg
   * falls back to its own internal font selection.
   */
  fontFile?: string;
  /**
   * Default ASS style string (force_style=) when the worker doesn't
   * pass one. Tuned for vertical short-form video.
   */
  defaultStyle?: string;
  logger?: Logger;
}

/**
 * Local ffmpeg-based subtitle adapter.
 *
 * `transcribe()` here is intentionally a stub — it returns a single cue
 * spanning the audio file. We do NOT do real STT in this adapter; the
 * subtitle worker computes cues from the script text + audio duration
 * (no STT needed since the script text is authoritative). The transcribe
 * method exists to satisfy the SubtitleProvider contract for future
 * adapters (whisper.cpp, Deepgram, etc.).
 *
 * `renderSubtitles()` does the real work: writes an SRT next to the
 * working dir and burns it into the input video via the `subtitles`
 * filter. Returns paths to the burned video, the SRT, and a VTT.
 */
export class LocalFfmpegSubtitleProvider implements SubtitleProvider {
  readonly capability = 'subtitle' as const;
  readonly vendor = 'local-ffmpeg-subtitle';
  private readonly binary: string;
  private readonly workingDir: string;
  private readonly fontFile?: string;
  private readonly defaultStyle: string;
  private readonly logger?: Logger;

  constructor(options: FfmpegSubtitleProviderOptions) {
    this.binary = options.binary ?? 'ffmpeg';
    this.workingDir = options.workingDir;
    if (options.fontFile !== undefined) this.fontFile = options.fontFile;
    if (options.logger) this.logger = options.logger;
    // Vertical-friendly defaults: large white text, thick black outline,
    // bottom-centered, padded ~12% from the bottom (Alignment=2 is bottom-center).
    this.defaultStyle =
      options.defaultStyle ??
      "FontName=DejaVu Sans,FontSize=12,PrimaryColour=&HFFFFFF&,OutlineColour=&H000000&,BackColour=&H80000000&,Bold=1,BorderStyle=1,Outline=2,Shadow=0,Alignment=2,MarginV=60";
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['ffmpeg-burn-in'],
      maxConcurrent: 2,
      notes:
        'Burn-in subtitles via ffmpeg `subtitles` filter. transcribe() is a stub — caller computes cues from script text + audio duration.',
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

  async transcribe(input: TranscribeInput): Promise<ProviderResult<TranscribeOutput>> {
    // Stub. The worker doesn't call this — it builds cues from script
    // text instead. Returning a one-cue placeholder keeps the
    // interface honest for any caller that does invoke it.
    const cue: TranscriptCue = { startMs: 0, endMs: 1000, text: '[no STT in this adapter]' };
    return {
      data: {
        cues: [cue],
        language: input.language ?? 'en',
        model: 'ffmpeg-burn-in',
      },
      telemetry: {
        vendor: this.vendor,
        model: 'ffmpeg-burn-in',
        latencyMs: 0,
        costUSD: 0,
        inputUnits: 1,
        outputUnits: 1,
        unitType: 'seconds',
      },
    };
  }

  async renderSubtitles(
    input: RenderSubtitlesInput,
  ): Promise<ProviderResult<RenderSubtitlesOutput>> {
    const startedAt = Date.now();
    // pipelineRunId is optional on CallContext (some non-pipeline calls
    // omit it). Fall back to a synthetic dir so the adapter doesn't blow up.
    const runId = input.context.pipelineRunId ?? `adhoc-${startedAt}`;
    const tmpDir = join(this.workingDir, 'subtitle', runId);
    await mkdir(tmpDir, { recursive: true });
    const srtPath = join(tmpDir, 'cues.srt');
    const vttPath = join(tmpDir, 'cues.vtt');
    const outputPath = join(tmpDir, 'subtitled.mp4');

    await writeFile(srtPath, cuesToSrt(input.cues));
    await writeFile(vttPath, cuesToVtt(input.cues));

    // ffmpeg `subtitles` filter expects a path; quote/escape because
    // colons and commas inside style strings collide with filter syntax.
    const styleArg = (input.styleTemplate ?? this.defaultStyle).replace(/'/g, "\\'");
    const filter = `subtitles=${escapeFilterPath(srtPath)}:force_style='${styleArg}'`;

    const argv = [
      this.binary,
      '-y',
      '-i',
      input.videoPath,
      '-vf',
      filter,
      '-c:a',
      'copy',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      outputPath,
    ];
    if (this.fontFile) {
      // -fontconfig isn't reliably available — passing the font via the
      // filter style is the portable path. Just log if a custom font
      // was requested so the caller can verify.
      this.logger?.debug({ fontFile: this.fontFile }, 'subtitle: custom font requested');
    }

    await this.run(argv, 120_000);

    return {
      data: {
        burnedInVideoPath: outputPath,
        srtPath,
        vttPath,
        model: 'ffmpeg-burn-in',
      },
      telemetry: {
        vendor: this.vendor,
        model: 'ffmpeg-burn-in',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: input.cues.length,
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
        reject(new Error(`ffmpeg exceeded ${timeoutMs}ms`));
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
          this.logger?.debug({ cmd, args }, 'ffmpeg subtitle ok');
          return resolve();
        }
        reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(0, 500)}`));
      });
    });
  }
}

/**
 * Distribute `text` (a single string or pre-tokenized words) across
 * `totalDurationMs` as evenly as possible, grouped into `wordsPerCue`-
 * sized cues. Used by the worker to convert the script's hook+beats+cta
 * into displayable captions without STT.
 *
 * Default `wordsPerCue=4` is the sweet spot for vertical short-form:
 * tight enough to read, loose enough not to flicker every 200ms.
 */
export function buildCuesFromText(
  text: string,
  totalDurationMs: number,
  options: { wordsPerCue?: number; minCueDurationMs?: number } = {},
): TranscriptCue[] {
  const wordsPerCue = options.wordsPerCue ?? 4;
  const minCueMs = options.minCueDurationMs ?? 600;
  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length > 0);
  if (words.length === 0 || totalDurationMs <= 0) return [];

  // Group words into chunks; trailing chunk may be shorter.
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += wordsPerCue) {
    chunks.push(words.slice(i, i + wordsPerCue).join(' '));
  }

  // Distribute time proportional to chunk word count (so a 4-word chunk
  // and a 2-word trailing chunk don't display for the same time).
  const totalWords = words.length;
  const cues: TranscriptCue[] = [];
  let cursor = 0;
  for (const chunk of chunks) {
    const chunkWords = chunk.split(' ').length;
    const proportional = Math.round((chunkWords / totalWords) * totalDurationMs);
    const dur = Math.max(minCueMs, proportional);
    const endMs = Math.min(totalDurationMs, cursor + dur);
    cues.push({ startMs: cursor, endMs, text: chunk });
    cursor = endMs;
    if (cursor >= totalDurationMs) break;
  }
  // Fix-up: if rounding left the last cue short of the audio end,
  // extend it so the captions persist until the audio finishes.
  const last = cues[cues.length - 1];
  if (last && last.endMs < totalDurationMs) last.endMs = totalDurationMs;
  return cues;
}

function cuesToSrt(cues: TranscriptCue[]): string {
  return cues
    .map((cue, i) => {
      const idx = i + 1;
      return `${idx}\n${msToSrt(cue.startMs)} --> ${msToSrt(cue.endMs)}\n${cue.text}\n`;
    })
    .join('\n');
}

function cuesToVtt(cues: TranscriptCue[]): string {
  const body = cues
    .map((cue) => `${msToVtt(cue.startMs)} --> ${msToVtt(cue.endMs)}\n${cue.text}\n`)
    .join('\n');
  return `WEBVTT\n\n${body}`;
}

function msToSrt(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const millis = ms % 1000;
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(millis, 3)}`;
}

function msToVtt(ms: number): string {
  return msToSrt(ms).replace(',', '.');
}

function pad(n: number, len: number): string {
  return n.toString().padStart(len, '0');
}

/**
 * Escape characters in a path so the ffmpeg filter parser accepts it
 * inside the `subtitles=` argument. Backslashes, colons (Windows-style
 * `C:\…`) and commas all need quoting.
 */
function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/,/g, '\\,').replace(/'/g, "\\'");
}
