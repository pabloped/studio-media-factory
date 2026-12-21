import { createHash } from 'node:crypto';
import { NotFoundError } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth } from '../common.js';
import type {
  GetOutput,
  PutInput,
  PutOutput,
  SignedUrlInput,
  StorageProvider,
} from '../capabilities/storage.js';
import { MOCK_VENDOR } from './_helpers.js';

interface StoredObject {
  body: Buffer;
  contentType: string;
  metadata: Record<string, string>;
}

/**
 * Process-local in-memory store. Wired in development for the worker and api
 * services. Production deployments swap in an S3-compatible adapter.
 */
export class InMemoryStorageProvider implements StorageProvider {
  readonly capability = 'storage' as const;
  readonly vendor = MOCK_VENDOR;
  private readonly objects = new Map<string, StoredObject>();

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['in-memory'],
      maxConcurrent: 32,
      notes: 'Process-local; not durable across restarts.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async put(input: PutInput): Promise<PutOutput> {
    const body = Buffer.isBuffer(input.body) ? input.body : Buffer.from(input.body);
    const sha256 = createHash('sha256').update(body).digest('hex');
    this.objects.set(input.path, {
      body,
      contentType: input.contentType,
      metadata: input.metadata ?? {},
    });
    return { storagePath: input.path, sha256, sizeBytes: body.length };
  }

  async get(path: string): Promise<GetOutput> {
    const obj = this.objects.get(path);
    if (!obj) throw new NotFoundError(`Object not found at ${path}`);
    return { body: obj.body, contentType: obj.contentType, metadata: obj.metadata };
  }

  async signedUrl(input: SignedUrlInput): Promise<string> {
    return `mem://${input.path}?ttl=${input.ttlSec}&method=${input.method ?? 'GET'}`;
  }

  async delete(path: string): Promise<void> {
    this.objects.delete(path);
  }
}
