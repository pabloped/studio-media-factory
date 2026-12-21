import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { ValidationError, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  MusicProvider,
  PickMusicInput,
  PickMusicOutput,
} from '../capabilities/music.js';

/**
 * Local music library provider. Reads tagged audio tracks from a
 * filesystem directory and picks the best match for the requested
 * `mood` via tag-token Jaccard similarity.
 *
 * Library convention:
 *   <libraryDir>/
 *     ├── upbeat-tech-01.mp3      # the audio file (mp3/wav/m4a/ogg)
 *     ├── upbeat-tech-01.json     # sidecar metadata: {title, license, tags[], durationSec}
 *     └── ...
 *
 * Tracks WITHOUT a sidecar are silently ignored (operator must tag
 * them explicitly to opt in).
 */

export interface LocalMusicLibraryProviderOptions {
  libraryDir: string;
  logger?: Logger;
}

interface TrackEntry {
  audioPath: string;
  title: string;
  license: string;
  tags: string[];
  durationSec: number;
}

const SUPPORTED_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac']);

export class LocalMusicLibraryProvider implements MusicProvider {
  readonly capability = 'music' as const;
  readonly vendor = 'local-music-library';
  private readonly libraryDir: string;
  private readonly logger?: Logger;
  /** Cache: scan the library on first use; subsequent calls reuse it.
   *  In-process only, no TTL. To pick up new tracks after dropping
   *  files in the library, restart the worker. */
  private cache: TrackEntry[] | null = null;

  constructor(options: LocalMusicLibraryProviderOptions) {
    this.libraryDir = options.libraryDir;
    if (options.logger) this.logger = options.logger;
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['local-fs'],
      maxConcurrent: 8,
      notes: `Reads tracks + sidecar JSON from ${this.libraryDir}`,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const s = await stat(this.libraryDir);
      if (!s.isDirectory()) {
        return {
          healthy: false,
          checkedAt: new Date().toISOString(),
          detail: `${this.libraryDir} is not a directory`,
        };
      }
      const tracks = await this.scan();
      return {
        healthy: tracks.length > 0,
        checkedAt: new Date().toISOString(),
        detail: `${tracks.length} tracks indexed`,
      };
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async pickTrack(input: PickMusicInput): Promise<ProviderResult<PickMusicOutput>> {
    const startedAt = Date.now();
    const tracks = await this.scan();
    if (tracks.length === 0) {
      throw new ValidationError(
        `Music library at ${this.libraryDir} has no tagged tracks (need <name>.json sidecars)`,
      );
    }

    const moodTokens = tokenize(input.mood);
    const ranked = tracks
      .map((t) => ({
        track: t,
        score: jaccard(moodTokens, new Set(t.tags.map((s) => s.toLowerCase()))),
        // Tie-break: closer duration wins (avoids picking a 15 s sting
        // when we need 3 min of underscore).
        durationDelta: Math.abs(t.durationSec - input.desiredDurationSec),
      }))
      .sort((a, b) => {
        if (a.score !== b.score) return b.score - a.score;
        return a.durationDelta - b.durationDelta;
      });

    const winner = ranked[0]!;
    if (winner.score === 0) {
      this.logger?.warn(
        { mood: input.mood, libraryDir: this.libraryDir, tracks: tracks.length },
        'music: no tag overlap with mood; falling back to closest-duration track',
      );
    }

    return {
      data: {
        trackPath: winner.track.audioPath,
        trackTitle: winner.track.title,
        trackLicense: winner.track.license,
        durationSec: winner.track.durationSec,
      },
      telemetry: {
        vendor: this.vendor,
        model: 'local-fs',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: 1,
        outputUnits: 1,
        unitType: 'seconds',
      },
    };
  }

  private async scan(): Promise<TrackEntry[]> {
    if (this.cache !== null) return this.cache;
    const entries: TrackEntry[] = [];
    let files: string[];
    try {
      files = await readdir(this.libraryDir);
    } catch (error: unknown) {
      this.logger?.warn(
        { dir: this.libraryDir, err: (error as Error).message },
        'music: library dir unreadable',
      );
      this.cache = [];
      return this.cache;
    }
    let withSidecar = 0;
    let derived = 0;
    for (const f of files) {
      const ext = extname(f).toLowerCase();
      if (!SUPPORTED_EXTS.has(ext)) continue;
      const audioPath = join(this.libraryDir, f);
      const sidecarPath = join(this.libraryDir, `${f.slice(0, -ext.length)}.json`);
      try {
        const raw = await readFile(sidecarPath, 'utf8');
        const meta = JSON.parse(raw) as {
          title?: unknown;
          license?: unknown;
          tags?: unknown;
          durationSec?: unknown;
        };
        if (
          typeof meta.title !== 'string' ||
          !Array.isArray(meta.tags) ||
          typeof meta.durationSec !== 'number'
        ) {
          this.logger?.warn({ sidecarPath }, 'music: sidecar JSON missing required fields');
          continue;
        }
        entries.push({
          audioPath,
          title: meta.title,
          license: typeof meta.license === 'string' ? meta.license : 'unknown',
          tags: meta.tags.filter((t): t is string => typeof t === 'string'),
          durationSec: meta.durationSec,
        });
        withSidecar++;
      } catch {
        // No sidecar — derive tags from filename + probe duration with
        // ffprobe. Operator can drop a sidecar JSON later for better
        // matching; this fallback ensures the library isn't empty just
        // because the operator forgot to write metadata.
        const fileTags = tagsFromFilename(f);
        const probedDuration = await probeDurationSec(audioPath);
        entries.push({
          audioPath,
          title: basename(f, ext),
          license: 'unknown (no sidecar)',
          tags: fileTags,
          durationSec: probedDuration ?? 60,
        });
        derived++;
      }
    }
    this.cache = entries;
    this.logger?.info(
      {
        libraryDir: this.libraryDir,
        indexed: entries.length,
        withSidecar,
        derivedFromFilename: derived,
      },
      'music: library scanned',
    );
    return this.cache;
  }
}

/**
 * Tokenize a filename into tag candidates. Strips file extension,
 * splits on common separators (- _ . spaces), drops generic words and
 * pure numbers. The result is the operator's "free tag" baseline; if
 * a sidecar JSON exists it overrides this.
 *
 * Example:
 *   "sonican-lo-fi-music-loop-sentimental-jazzy-love-473154.mp3"
 *   -> ["sonican", "lo", "fi", "loop", "sentimental", "jazzy", "love"]
 */
function tagsFromFilename(name: string): string[] {
  const stop = new Set([
    'music', 'song', 'audio', 'track', 'background',
    'free', 'no', 'copyright', 'royalty', 'royaltyfree',
    'mp3', 'wav', 'm4a', 'ogg', 'flac',
    'youtube', 'video', 'promotion',
    'the', 'a', 'an', 'of', 'for', 'with', 'and', 'or',
  ]);
  return name
    .toLowerCase()
    .replace(/\.[^.]+$/, '')        // strip extension
    .split(/[-_.\s]+/)
    .filter((t) => t.length > 1 && !/^\d+$/.test(t) && !stop.has(t));
}

/**
 * ffprobe the audio file for its real duration in seconds. Best-effort:
 * if ffprobe is missing or fails, returns null and the caller falls
 * back to a default (e.g. 60 s).
 */
async function probeDurationSec(audioPath: string): Promise<number | null> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffprobe',
      [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        audioPath,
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
      resolve(Number.isFinite(n) ? n : null);
    });
  });
}

function tokenize(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 1),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}
