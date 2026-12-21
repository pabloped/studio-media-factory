import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { TransientError, ValidationError, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  AvatarLipsyncProvider,
  LipsyncInput,
  LipsyncOutput,
} from '../capabilities/lipsync.js';

export interface LocalWav2LipProviderOptions {
  baseUrl: string;
  /**
   * Host-side path to the bind-mounted output dir of the Wav2Lip
   * container (default `<repo>/infra/lipsync/output`). The container
   * writes results to `/app/output/<job_id>/result.mp4` which lands
   * here. The adapter reads the file by path rather than streaming
   * the binary back through HTTP.
   */
  outputDir: string;
  /**
   * Hard cap on a single generation (queue + run). Wav2Lip CPU runs
   * are 30-90 s for short clips; GPU 5-15 s. Default 600 000 (10 min)
   * so a stuck job doesn't pin the worker indefinitely.
   */
  timeoutMs?: number;
  /**
   * How often to poll `GET /lipsync/jobs/{id}` while waiting. Lower =
   * tighter latency, higher = less HTTP chatter. 2000 ms is fine for
   * 30+ s jobs.
   */
  pollIntervalMs?: number;
  logger?: Logger;
}

interface JobResponse {
  state: 'queued' | 'running' | 'done' | 'error';
  output_path?: string;
  rel_output?: string;
  size_bytes?: number;
  error?: string;
}

interface AsyncEnqueueResponse {
  job_id: string;
  rel_output: string;
}

/**
 * Wav2Lip HTTP adapter (matches the FastAPI server in
 * `infra/lipsync/server.py`).
 *
 * Flow:
 *   1. POST /lipsync/async with multipart {image, audio}
 *   2. Poll GET /lipsync/jobs/{id} until state ∈ {done, error}
 *   3. Read the resulting mp4 from the host-side output dir (the
 *      container writes there via a docker-compose bind mount, so we
 *      avoid streaming megabytes back through HTTP).
 *
 * Errors:
 *   - 4xx from the server (face not detected, bad input)  → ValidationError
 *   - Timeout, 5xx, network                                → TransientError
 *
 * Returns the **absolute filesystem path** of the result mp4 in
 * `storagePath`. The lipsync worker reads it and uploads to storage.
 */
export class LocalWav2LipLipsyncProvider implements AvatarLipsyncProvider {
  readonly capability = 'lipsync' as const;
  readonly vendor = 'local-wav2lip';
  private readonly options: Required<
    Pick<LocalWav2LipProviderOptions, 'baseUrl' | 'outputDir' | 'timeoutMs' | 'pollIntervalMs'>
  > &
    LocalWav2LipProviderOptions;

  constructor(options: LocalWav2LipProviderOptions) {
    this.options = {
      timeoutMs: 600_000,
      pollIntervalMs: 2_000,
      ...options,
    };
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['wav2lip_gan'],
      maxConcurrent: 1,
      notes:
        'Wav2Lip via local FastAPI server. CPU-mode by default; ~30-90 s per 5 s clip.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const res = await this.fetch('/health', { method: 'GET' });
      const ok = res.ok;
      let detail: string | undefined;
      try {
        const body = (await res.json()) as { checkpoint_present?: boolean };
        if (body.checkpoint_present === false) {
          detail = 'checkpoint missing';
        }
      } catch {
        // ignore JSON parse failures — health endpoint may be evolving.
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

  async renderTalkingHead(
    input: LipsyncInput,
  ): Promise<ProviderResult<LipsyncOutput>> {
    const startedAt = Date.now();

    // Read image + audio from the absolute paths passed in by the
    // worker. The worker materializes them from storage first.
    const [imageBytes, audioBytes] = await Promise.all([
      readFile(input.identityImagePath),
      readFile(input.audioPath),
    ]);

    // Multipart upload to /lipsync/async.
    const form = new FormData();
    form.append(
      'image',
      new Blob([new Uint8Array(imageBytes)]),
      basename(input.identityImagePath),
    );
    form.append(
      'audio',
      new Blob([new Uint8Array(audioBytes)]),
      basename(input.audioPath),
    );

    let enqueue: AsyncEnqueueResponse;
    try {
      const res = await this.fetch('/lipsync/async', { method: 'POST', body: form });
      if (!res.ok) {
        const body = await res.text();
        if (res.status >= 400 && res.status < 500) {
          throw new ValidationError(
            `Wav2Lip rejected request (${res.status}): ${body.slice(0, 200)}`,
          );
        }
        throw new TransientError(`Wav2Lip enqueue failed (${res.status}): ${body.slice(0, 200)}`);
      }
      enqueue = (await res.json()) as AsyncEnqueueResponse;
    } catch (error: unknown) {
      if (error instanceof ValidationError) throw error;
      throw error instanceof Error
        ? new TransientError(`Wav2Lip enqueue error: ${error.message}`, { cause: error })
        : new TransientError('Wav2Lip enqueue error');
    }

    // Poll until terminal state or timeout.
    const deadline = startedAt + this.options.timeoutMs;
    let last: JobResponse | undefined;
    while (Date.now() < deadline) {
      await sleep(this.options.pollIntervalMs);
      try {
        const res = await this.fetch(`/lipsync/jobs/${enqueue.job_id}`, { method: 'GET' });
        if (!res.ok) {
          // Treat as transient; another poll might recover.
          continue;
        }
        last = (await res.json()) as JobResponse;
        if (last.state === 'done') break;
        if (last.state === 'error') {
          // Surface a generous slice — Wav2Lip's most useful error
          // info is in the LAST ~1500 chars of the python traceback
          // (audio.py / inference.py line numbers + the actual
          // numpy/librosa exception). Truncating to 300 hid the root
          // cause for several runs.
          const err = last.error ?? 'unknown';
          const tail = err.length > 2000 ? err.slice(-2000) : err;
          throw new TransientError(`Wav2Lip job failed: ${tail}`);
        }
      } catch (error: unknown) {
        if (error instanceof TransientError) throw error;
        // Transient network error — keep polling until deadline.
        this.options.logger?.debug(
          { err: error instanceof Error ? error.message : 'unknown' },
          'wav2lip poll error; will retry',
        );
      }
    }
    if (!last || last.state !== 'done') {
      throw new TransientError(
        `Wav2Lip job ${enqueue.job_id} did not finish in ${this.options.timeoutMs} ms (last state: ${last?.state ?? 'unknown'})`,
      );
    }

    // The container wrote /app/output/{job_id}/result.mp4 → host path
    // = <outputDir>/{job_id}/result.mp4 via the bind mount.
    const hostPath = join(this.options.outputDir, enqueue.rel_output);

    // Wav2Lip doesn't report duration in the response, but the input
    // audio is authoritative — caller can trust audio.durationMs.
    // We still return *some* duration so the worker can populate
    // VideoAsset.durationMs without a separate ffprobe round-trip.
    const audioDurationMs = estimateWavDurationMs(audioBytes);

    return {
      data: {
        storagePath: hostPath,
        durationMs: audioDurationMs,
        // Wav2Lip outputs video at the same resolution as the input
        // image. We don't probe the file here; the worker can ffprobe
        // if it needs exact dimensions, but for SDXL 9:16 outputs the
        // common case is 768x1344 etc.
        width: 0,
        height: 0,
        model: 'wav2lip_gan',
      },
      telemetry: {
        vendor: this.vendor,
        model: 'wav2lip_gan',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: 1,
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
        `Wav2Lip fetch ${path} failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Best-effort WAV duration from a raw byte buffer. Reads the standard
 * 44-byte RIFF/WAVE header. Falls back to 0 if the header doesn't
 * look right (caller can fall through to ffprobe or trust the audio
 * asset metadata upstream).
 */
function estimateWavDurationMs(bytes: Buffer): number {
  if (bytes.length < 44) return 0;
  if (bytes.toString('ascii', 0, 4) !== 'RIFF') return 0;
  if (bytes.toString('ascii', 8, 12) !== 'WAVE') return 0;
  // sample rate at offset 24, byte rate at offset 28, data chunk size
  // typically at offset 40 (assuming standard fmt chunk of 16 bytes).
  const sampleRate = bytes.readUInt32LE(24);
  const byteRate = bytes.readUInt32LE(28);
  if (sampleRate === 0 || byteRate === 0) return 0;
  // Find the 'data' chunk; with a non-standard fmt chunk size the data
  // offset shifts. Quick scan: look for 'data' marker.
  let dataOffset = 36;
  while (dataOffset < bytes.length - 8) {
    if (bytes.toString('ascii', dataOffset, dataOffset + 4) === 'data') {
      const dataSize = bytes.readUInt32LE(dataOffset + 4);
      return Math.round((dataSize / byteRate) * 1000);
    }
    dataOffset += 1;
  }
  return 0;
}
