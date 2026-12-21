import type { Adapter } from '../common.js';

export interface PutInput {
  path: string;
  body: Buffer | Uint8Array;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface PutOutput {
  storagePath: string;
  sha256: string;
  sizeBytes: number;
}

export interface GetOutput {
  body: Buffer;
  contentType: string;
  metadata: Record<string, string>;
}

export interface SignedUrlInput {
  path: string;
  ttlSec: number;
  method?: 'GET' | 'PUT';
}

export interface StorageProvider extends Adapter {
  readonly capability: 'storage';
  put(input: PutInput): Promise<PutOutput>;
  get(path: string): Promise<GetOutput>;
  signedUrl(input: SignedUrlInput): Promise<string>;
  delete(path: string): Promise<void>;
}
