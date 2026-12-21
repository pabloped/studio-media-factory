import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { TransientError, ValidationError, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  RenderSubtitlesInput,
  RenderSubtitlesOutput,
  SubtitleProvider,
  TranscribeInput,
  TranscribeOutput,
  TranscriptCue,
} from '../capabilities/subtitle.js';

export interface LocalWhisperSubtitleProviderOptions {
  baseUrl: string;
  /** ffmpeg binary on the HOST (subtitle burn-in runs on the host,
   *  not inside the whisper container). Default `ffmpeg`. */
  ffmpegBinary?: string;
  /** Working dir for SRT/ASS files + burned mp4. */
  workingDir: string;
  /** HTTP timeout for the /transcribe call. Default 600 000 (10 min). */
  timeoutMs?: number;
  /** ASS karaoke style. One of:
   *  - 'tiktok-yellow': big white text, current word yellow
   *  - 'tiktok-cyan':   big white text, current word cyan
   *  - 'tiktok-green':  big white text, current word green
   *  Default 'tiktok-yellow'. */
  defaultStyle?: 'tiktok-yellow' | 'tiktok-cyan' | 'tiktok-green';
  logger?: Logger;
}

/**
 * Whisper-driven subtitle provider with ASS karaoke output.
 *
 * Differences vs `LocalFfmpegSubtitleProvider`:
 *   - Real STT (whisper.cpp) for word-level timing — much more accurate
 *     than the script-text-distribution heuristic.
 *   - Outputs ASS, not SRT. ASS supports `\k<centiseconds>` karaoke
 *     tags that highlight one word at a time as the audio plays.
 *   - Uses bigger, centered fonts ("TikTok style") that work well on
 *     vertical Shorts AND horizontal long-form on a phone screen.
 *
 * Use the simpler ffmpeg-only provider when you don't need real timing
 * (script-text distribution is "good enough" for short-form).
 */
export class LocalWhisperSubtitleProvider implements SubtitleProvider {
  readonly capability = 'subtitle' as const;
  readonly vendor = 'local-whisper-subtitle';
  private readonly options: Required<
    Pick<LocalWhisperSubtitleProviderOptions, 'baseUrl' | 'workingDir' | 'timeoutMs' | 'defaultStyle' | 'ffmpegBinary'>
  > &
    LocalWhisperSubtitleProviderOptions;

  constructor(options: LocalWhisperSubtitleProviderOptions) {
    this.options = {
      timeoutMs: 600_000,
      defaultStyle: 'tiktok-yellow',
      ffmpegBinary: 'ffmpeg',
      ...options,
    };
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['whisper.cpp'],
      maxConcurrent: 2,
      notes: 'Word-level STT via whisper.cpp + ASS karaoke burn-in. CPU mode.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const res = await this.fetch('/health', { method: 'GET' });
      const ok = res.ok;
      let detail: string | undefined;
      try {
        const body = (await res.json()) as { model_present?: boolean };
        if (body.model_present === false) detail = 'model file missing';
      } catch {
        // ignore
      }
      const result: ProviderHealth = {
        healthy: ok,
        checkedAt: new Date().toISOString(),
      };
      if (detail !== undefined) result.detail = detail;
      return result;
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async transcribe(input: TranscribeInput): Promise<ProviderResult<TranscribeOutput>> {
    const startedAt = Date.now();
    const audioBytes = await readFile(input.audioPath);
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(audioBytes)]), basename(input.audioPath));
    if (input.language) form.append('language', input.language);

    let body: { language?: string; words?: { w: string; start: number; end: number }[] };
    try {
      const res = await this.fetch('/transcribe', { method: 'POST', body: form });
      if (!res.ok) {
        const text = await res.text();
        throw res.status >= 400 && res.status < 500
          ? new ValidationError(`Whisper rejected (${res.status}): ${text.slice(0, 200)}`)
          : new TransientError(`Whisper transcribe failed (${res.status}): ${text.slice(0, 200)}`);
      }
      body = (await res.json()) as typeof body;
    } catch (error: unknown) {
      if (error instanceof ValidationError || error instanceof TransientError) throw error;
      throw new TransientError(
        `Whisper transcribe error: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }

    // Convert {w, start, end} → TranscriptCue (one cue per word).
    // The renderSubtitles step regroups into 2-4 word chunks for the
    // ASS karaoke timing; keeping per-word here gives that step full
    // freedom over chunking.
    const cues: TranscriptCue[] = (body.words ?? []).map((w) => ({
      startMs: w.start,
      endMs: w.end,
      text: w.w,
    }));

    return {
      data: {
        cues,
        language: body.language ?? input.language ?? 'en',
        model: 'whisper.cpp',
      },
      telemetry: {
        vendor: this.vendor,
        model: 'whisper.cpp',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: cues.length,
        outputUnits: cues.length,
        unitType: 'seconds',
      },
    };
  }

  async renderSubtitles(
    input: RenderSubtitlesInput,
  ): Promise<ProviderResult<RenderSubtitlesOutput>> {
    const startedAt = Date.now();
    const runId = input.context.pipelineRunId ?? `adhoc-${startedAt}`;
    const tmpDir = join(this.options.workingDir, 'whisper-subtitle', runId);
    await mkdir(tmpDir, { recursive: true });
    const assPath = join(tmpDir, 'cues.ass');
    const outputPath = join(tmpDir, 'subtitled.mp4');

    // Decide style. The caller may pass a styleTemplate string that
    // matches our enum; otherwise defaults.
    const style = (input.styleTemplate as
      | 'tiktok-yellow'
      | 'tiktok-cyan'
      | 'tiktok-green'
      | undefined) ?? this.options.defaultStyle;

    // Group per-word cues into 2-4 word chunks. Each chunk becomes one
    // ASS Dialogue line with `\k` karaoke timing per word inside.
    const chunks = chunkWords(input.cues, 3);
    await writeFile(assPath, buildAssKaraoke(chunks, style));

    const filter = `ass=${escapeFilterPath(assPath)}`;
    const argv = [
      this.options.ffmpegBinary,
      '-y',
      '-i', input.videoPath,
      '-vf', filter,
      '-c:a', 'copy',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-pix_fmt', 'yuv420p',
      outputPath,
    ];

    await this.run(argv, 120_000);

    return {
      data: {
        burnedInVideoPath: outputPath,
        srtPath: assPath, // ASS, not SRT — we reuse the field
        model: 'whisper.cpp+ass-karaoke',
      },
      telemetry: {
        vendor: this.vendor,
        model: 'whisper.cpp+ass-karaoke',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: input.cues.length,
        outputUnits: 1,
        unitType: 'seconds',
      },
    };
  }

  private async fetch(path: string, init: RequestInit): Promise<Response> {
    const url = `${this.options.baseUrl.replace(/\/$/, '')}${path}`;
    try {
      return await fetch(url, init);
    } catch (error: unknown) {
      throw new TransientError(
        `Whisper fetch ${path} failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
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
          this.options.logger?.debug({ cmd, args }, 'ffmpeg ass-burn ok');
          return resolve();
        }
        reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(0, 500)}`));
      });
    });
  }
}

interface WordCue {
  text: string;
  startMs: number;
  endMs: number;
}

function chunkWords(cues: TranscriptCue[], wordsPerChunk: number): WordCue[][] {
  const chunks: WordCue[][] = [];
  for (let i = 0; i < cues.length; i += wordsPerChunk) {
    const slice = cues.slice(i, i + wordsPerChunk).map((c) => ({
      text: c.text,
      startMs: c.startMs,
      endMs: c.endMs,
    }));
    if (slice.length > 0) chunks.push(slice);
  }
  return chunks;
}

/**
 * Build an ASS subtitle file with karaoke timing. Each chunk becomes
 * one Dialogue line; each word inside has a `\k<centiseconds>` tag
 * that ASS players (libass via ffmpeg) interpret to highlight the
 * word for that duration using the secondary color.
 *
 * Style colors are in `&H<AABBGGRR>` (ASS uses BGR not RGB).
 */
function buildAssKaraoke(
  chunks: WordCue[][],
  style: 'tiktok-yellow' | 'tiktok-cyan' | 'tiktok-green',
): string {
  // Highlight color for the active word.
  const highlight = {
    'tiktok-yellow': '&H0000FFFF', // yellow
    'tiktok-cyan': '&H00FFFFFF',   // cyan-ish (will tweak)
    'tiktok-green': '&H0000FF00',  // green
  }[style];

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Inter,72,&H00FFFFFF,${highlight},&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,4,2,5,80,80,80,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  for (const chunk of chunks) {
    if (chunk.length === 0) continue;
    const start = chunk[0]!.startMs;
    const end = chunk[chunk.length - 1]!.endMs;
    // Karaoke text: each word prefixed by `{\k<centiseconds>}`. The
    // duration is how long ASS holds the secondary (highlight) color
    // on that word before moving on.
    const text = chunk
      .map((w) => {
        const durCs = Math.max(1, Math.round((w.endMs - w.startMs) / 10));
        // `\kf` = "kf" (karaoke fill, smooth) variant. `\k` is also fine.
        return `{\\kf${durCs}}${w.text} `;
      })
      .join('');
    lines.push(
      `Dialogue: 0,${msToAss(start)},${msToAss(end)},Default,,0,0,0,,${text.trim()}`,
    );
  }
  return header + lines.join('\n') + '\n';
}

function msToAss(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const cs = Math.floor((ms % 1000) / 10);
  return `${h}:${pad(m, 2)}:${pad(s, 2)}.${pad(cs, 2)}`;
}

function pad(n: number, len: number): string {
  return n.toString().padStart(len, '0');
}

function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/,/g, '\\,').replace(/'/g, "\\'");
}
