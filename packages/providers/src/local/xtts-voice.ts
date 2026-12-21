import { TransientError, ValidationError, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  VoiceCloneInput,
  VoiceCloneOutput,
  VoiceProvider,
  VoiceSynthesizeInput,
  VoiceSynthesizeOutput,
} from '../capabilities/voice.js';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export interface LocalXTTSVoiceProviderOptions {
  /**
   * Base URL of the daswer123/xtts-api-server instance. Default
   * matches the docker-compose binding (127.0.0.1:8020).
   */
  baseUrl: string;
  /**
   * Default ISO language code applied when the synthesize call doesn't
   * specify one. XTTS-v2 supports 17 languages — see the upstream
   * README. Default 'en'.
   */
  defaultLanguage?: string;
  /**
   * HTTP timeout (ms). Synthesis is roughly 0.5x realtime on a modern
   * GPU — for a 30 s line at 0.5x, that's 15 s. 60 s default gives
   * comfortable margin.
   */
  timeoutMs?: number;
  /**
   * Local filesystem path of the XTTS speakers folder. The XTTS server's
   * `-sf` flag points at a directory inside the container; this path is
   * the **host-side** bind mount of the same directory. We write voice
   * sample WAVs here directly because the daswer123/xtts-api-server
   * wrapper has no `/upload_speaker` endpoint — XTTS picks up files
   * dropped in the speakers dir.
   *
   * If the suite and XTTS run on different machines, point this at
   * a shared volume / NFS path / S3 sync target; the WAV must end up
   * in the directory XTTS reads from.
   */
  speakersDir?: string;
  /**
   * Hard cap on characters per synthesize call. XTTS-v2 has an internal
   * ~400-char limit and starts hallucinating (white noise, repeats,
   * cut-offs) above ~250 chars. We split the input into sentence-aligned
   * chunks under this limit and concatenate the resulting WAVs. Default
   * 220 — safe across all 17 supported languages.
   */
  maxCharsPerChunk?: number;
  /**
   * Path to the ffmpeg binary used to concatenate per-chunk WAVs.
   * Default 'ffmpeg' (PATH lookup).
   */
  ffmpegBinary?: string;
  /**
   * Inter-chunk silence in milliseconds. Avoids hard splices between
   * sentence chunks that would sound like cuts. Default 80 ms.
   */
  chunkSilenceMs?: number;
  logger?: Logger;
}

/**
 * HTTP adapter for a locally-running XTTS-v2 server (daswer123/xtts-api-server).
 *
 * Maps the canonical synthesize/cloneVoice contract to two endpoints:
 *  - `POST /tts_to_audio/` — synthesize text → WAV bytes
 *  - `POST /upload_speaker` (multipart) — register a voice clone from a
 *    6-30 s WAV sample
 *
 * Returns the synthesized audio as a `data:audio/wav;base64,…` URL in
 * `storagePath`, matching the convention the voice worker uses for the
 * mock (the worker materializes via `materializeAssetBody` which can
 * handle data: URLs the same way it handles file://, http:// and
 * opaque mock keys).
 */
export class LocalXTTSVoiceProvider implements VoiceProvider {
  readonly capability = 'voice' as const;
  readonly vendor = 'local-xtts';
  private readonly options: Required<
    Pick<LocalXTTSVoiceProviderOptions, 'baseUrl' | 'timeoutMs' | 'defaultLanguage'>
  > &
    LocalXTTSVoiceProviderOptions;

  constructor(options: LocalXTTSVoiceProviderOptions) {
    this.options = {
      timeoutMs: 60_000,
      defaultLanguage: 'en',
      ...options,
    };
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['xtts_v2'],
      supportsIdentity: true,
      maxConcurrent: 1,
      notes: 'Local XTTS-v2 HTTP adapter (zero-shot voice cloning). Falls back to mock when unreachable.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const res = await this.fetch('/docs', { method: 'GET' });
      return { healthy: res.ok, checkedAt: new Date().toISOString() };
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async synthesize(
    input: VoiceSynthesizeInput,
  ): Promise<ProviderResult<VoiceSynthesizeOutput>> {
    const startedAt = Date.now();
    const language = input.language || this.options.defaultLanguage;
    const maxChars = this.options.maxCharsPerChunk ?? 220;
    const chunks = splitForXTTS(input.text, maxChars);

    // Synthesize each chunk in series. XTTS is single-concurrent on a
    // single GPU anyway, and parallel calls only race for VRAM.
    const chunkBuffers: Buffer[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i] as string;
      const bytes = await this.synthesizeOneChunk(chunk, input.voiceId, language);
      chunkBuffers.push(bytes);
      this.options.logger?.debug?.(
        { chunkIndex: i, totalChunks: chunks.length, chars: chunk.length, bytes: bytes.length },
        'XTTS: chunk synthesized',
      );
    }

    // Stitch with a small silence between chunks to avoid hard splices.
    const audioBytes =
      chunkBuffers.length === 1
        ? (chunkBuffers[0] as Buffer)
        : await this.concatWavs(chunkBuffers, this.options.chunkSilenceMs ?? 80);

    const dataUrl = `data:audio/wav;base64,${audioBytes.toString('base64')}`;
    const estimatedDurationMs = Math.round((audioBytes.length / 48_000) * 1000);
    return {
      data: {
        storagePath: dataUrl,
        durationMs: estimatedDurationMs,
        format: 'wav',
        sampleRate: 24_000,
        model: 'xtts_v2',
      },
      telemetry: {
        vendor: this.vendor,
        model: 'xtts_v2',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: input.text.length,
        outputUnits: estimatedDurationMs,
        unitType: 'characters',
      },
    };
  }

  private async synthesizeOneChunk(
    text: string,
    voiceId: string,
    language: string,
  ): Promise<Buffer> {
    const body = { text, speaker_wav: voiceId, language };
    try {
      const res = await this.fetch('/tts_to_audio/', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      });
      if (!res.ok) {
        if (res.status === 422 || res.status === 404) {
          const errBody = await res.text();
          throw new ValidationError(
            `XTTS rejected synthesize (${res.status}): ${errBody.slice(0, 200)}`,
          );
        }
        throw new TransientError(`XTTS synthesize failed (${res.status})`);
      }
      const arrayBuffer = await res.arrayBuffer();
      return Buffer.from(arrayBuffer);
    } catch (error: unknown) {
      if (error instanceof ValidationError) throw error;
      throw error instanceof Error
        ? new TransientError(`XTTS synthesize error: ${error.message}`, { cause: error })
        : new TransientError('XTTS synthesize error');
    }
  }

  /**
   * Concatenate per-chunk WAV buffers using ffmpeg's concat demuxer,
   * inserting `silenceMs` of digital silence between adjacent chunks.
   * This avoids the click/pop you get from raw RIFF stitching when
   * sample boundaries don't align, and it sounds more natural than
   * butting two TTS chunks against each other.
   */
  private async concatWavs(parts: Buffer[], silenceMs: number): Promise<Buffer> {
    const dir = await mkdtemp(join(tmpdir(), 'aivg-xtts-concat-'));
    const ffmpeg = this.options.ffmpegBinary ?? 'ffmpeg';
    try {
      const partPaths: string[] = [];
      for (let i = 0; i < parts.length; i++) {
        const p = join(dir, `part-${i}.wav`);
        await writeFile(p, parts[i] as Buffer);
        partPaths.push(p);
      }
      const silencePath = join(dir, 'silence.wav');
      await runFfmpeg(ffmpeg, [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi',
        '-i', `anullsrc=r=24000:cl=mono`,
        '-t', (silenceMs / 1000).toFixed(3),
        '-c:a', 'pcm_s16le',
        silencePath,
      ]);
      const listLines: string[] = [];
      for (let i = 0; i < partPaths.length; i++) {
        listLines.push(`file '${partPaths[i]}'`);
        if (i < partPaths.length - 1) listLines.push(`file '${silencePath}'`);
      }
      const listPath = join(dir, 'list.txt');
      await writeFile(listPath, listLines.join('\n'), 'utf8');
      const outPath = join(dir, 'out.wav');
      await runFfmpeg(ffmpeg, [
        '-y', '-loglevel', 'error',
        '-f', 'concat',
        '-safe', '0',
        '-i', listPath,
        '-ar', '24000',
        '-ac', '1',
        '-c:a', 'pcm_s16le',
        outPath,
      ]);
      return await readFile(outPath);
    } catch (err) {
      this.options.logger?.warn(
        { err: err instanceof Error ? err.message : 'unknown' },
        'XTTS: concat failed, returning first chunk only',
      );
      return parts[0] as Buffer;
    } finally {
      rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async cloneVoice(
    input: VoiceCloneInput,
  ): Promise<ProviderResult<VoiceCloneOutput>> {
    const startedAt = Date.now();
    if (input.samplePaths.length === 0) {
      throw new ValidationError('XTTS cloneVoice requires at least one sample path');
    }
    if (input.samplePaths.length > 1) {
      this.options.logger?.info(
        { provided: input.samplePaths.length },
        'XTTS: multiple sample paths provided; using first only (XTTS is single-sample zero-shot)',
      );
    }
    const samplePath = input.samplePaths[0];
    if (!samplePath) {
      throw new ValidationError('XTTS cloneVoice: sample path is empty');
    }
    if (!this.options.speakersDir) {
      throw new ValidationError(
        'XTTS cloneVoice: XTTS_SPEAKERS_DIR not configured. Set it to the host-side path of the bind-mounted speakers folder (e.g. infra/xtts/speakers).',
      );
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(samplePath);
    } catch (error: unknown) {
      throw new ValidationError(
        `XTTS cloneVoice: cannot read sample at ${samplePath} (${(error as Error).message})`,
      );
    }
    // Basic sanity — XTTS expects WAV. Magic bytes "RIFF....WAVE".
    if (
      bytes.length < 12 ||
      bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WAVE'
    ) {
      throw new ValidationError(
        `XTTS cloneVoice: ${samplePath} is not a WAV file (use ffmpeg to convert MP3/OGG/M4A → WAV first)`,
      );
    }

    // Sanitize the label into a filename-safe voice id — XTTS uses the
    // WAV filename (without extension) as the speaker key, so the
    // `vendorVoiceId` we return must match what XTTS will list at
    // /speakers later.
    const safeLabel = input.label
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    const voiceId = safeLabel || basename(samplePath, '.wav');
    const filename = `${voiceId}.wav`;
    const targetPath = join(this.options.speakersDir, filename);

    // The wrapper has no upload endpoint — drop the WAV in the speakers
    // folder XTTS scans. (The container side of the same path is
    // /home/xtts/speakers via the bind mount in docker-compose.yml.)
    try {
      await mkdir(this.options.speakersDir, { recursive: true });
      await writeFile(targetPath, bytes);
    } catch (error: unknown) {
      throw new TransientError(
        `XTTS cloneVoice: cannot write to speakers dir ${this.options.speakersDir} (${(error as Error).message})`,
      );
    }

    this.options.logger?.info(
      {
        voiceId,
        samplePath,
        targetPath,
        bytes: bytes.length,
      },
      'XTTS: voice clone written to speakers folder',
    );
    return {
      data: { vendorVoiceId: voiceId, model: 'xtts_v2' },
      telemetry: {
        vendor: this.vendor,
        model: 'xtts_v2',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: 1,
        outputUnits: 1,
        unitType: 'calls',
      },
    };
  }

  private async fetch(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    try {
      return await fetch(`${this.options.baseUrl.replace(/\/$/, '')}${path}`, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Split text into XTTS-safe chunks. The strategy:
 *   1. Split on sentence terminators (. ! ?), keeping the punctuation.
 *   2. Greedily pack sentences into chunks ≤ maxChars.
 *   3. If a single sentence exceeds maxChars, split it on commas/semicolons,
 *      then on whitespace as a last resort. Never break a word mid-character.
 *
 * Exported for tests and reuse by other TTS adapters with similar limits.
 */
export function splitForXTTS(text: string, maxChars: number): string[] {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed.length === 0) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  // Sentence-level split. The lookbehind keeps the terminator with the
  // preceding sentence ("Hello." not "Hello" + ".").
  const sentences = trimmed
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      // Flush whatever's accumulated so far.
      if (current.length > 0) {
        chunks.push(current);
        current = '';
      }
      // Sub-split the giant sentence on commas/semicolons.
      for (const sub of splitLongSentence(sentence, maxChars)) {
        if (current.length === 0) current = sub;
        else if (current.length + 1 + sub.length <= maxChars) current = `${current} ${sub}`;
        else {
          chunks.push(current);
          current = sub;
        }
      }
      continue;
    }
    if (current.length === 0) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxChars) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function splitLongSentence(sentence: string, maxChars: number): string[] {
  // Try comma/semicolon first.
  const parts = sentence
    .split(/(?<=[,;:])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const out: string[] = [];
  for (const p of parts) {
    if (p.length <= maxChars) {
      out.push(p);
    } else {
      // Last resort: hard wrap on word boundaries.
      let buf = '';
      for (const word of p.split(/\s+/)) {
        if (buf.length === 0) buf = word;
        else if (buf.length + 1 + word.length <= maxChars) buf = `${buf} ${word}`;
        else {
          out.push(buf);
          buf = word;
        }
      }
      if (buf.length > 0) out.push(buf);
    }
  }
  return out;
}

function runFfmpeg(binary: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('ffmpeg concat exceeded 60s'));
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
