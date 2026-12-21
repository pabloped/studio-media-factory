import { createHash } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { NotFoundError } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth } from '../common.js';
import type {
  GetOutput,
  PutInput,
  PutOutput,
  SignedUrlInput,
  StorageProvider,
} from '../capabilities/storage.js';

export interface LocalStorageProviderOptions {
  rootDir: string;
}

/**
 * Filesystem-backed storage provider. Used when LOCAL_ASSET_STORAGE_PATH is
 * configured — pairs with the local image / ffmpeg providers so the entire
 * pipeline can operate on real binary files without an S3-compatible store.
 */
export class LocalStorageProvider implements StorageProvider {
  readonly capability = 'storage' as const;
  readonly vendor = 'local-fs';
  private readonly rootDir: string;

  constructor(options: LocalStorageProviderOptions) {
    this.rootDir = resolve(options.rootDir);
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['local-fs'],
      maxConcurrent: 32,
      notes: 'Stores objects under LOCAL_ASSET_STORAGE_PATH. Not suitable for production.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      await mkdir(this.rootDir, { recursive: true });
      return { healthy: true, checkedAt: new Date().toISOString() };
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async put(input: PutInput): Promise<PutOutput> {
    const target = this.path(input.path);
    await mkdir(dirname(target), { recursive: true });
    const body = Buffer.isBuffer(input.body) ? input.body : Buffer.from(input.body);
    await writeFile(target, body);
    const sha256 = createHash('sha256').update(body).digest('hex');
    return { storagePath: input.path, sha256, sizeBytes: body.length };
  }

  async get(path: string): Promise<GetOutput> {
    try {
      const body = await readFile(this.path(path));
      return { body, contentType: 'application/octet-stream', metadata: {} };
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError(`Object not found at ${path}`);
      }
      throw error;
    }
  }

  async signedUrl(input: SignedUrlInput): Promise<string> {
    return `file://${this.path(input.path)}?ttl=${input.ttlSec}&method=${input.method ?? 'GET'}`;
  }

  async delete(path: string): Promise<void> {
    try {
      await unlink(this.path(path));
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private path(key: string): string {
    return join(this.rootDir, key);
  }
}
