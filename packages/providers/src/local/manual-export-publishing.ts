import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newPrefixedId } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  GetPostStatusInput,
  GetPostStatusOutput,
  PublishPostInput,
  PublishPostOutput,
  PublishingProvider,
} from '../capabilities/publishing.js';

export interface ManualExportPublishingOptions {
  exportDir: string;
  /**
   * The platform name written into the export bundle so analysts know which
   * channel an operator is supposed to publish it on. Default `manual-export`.
   */
  platform?: string;
}

interface ManifestEntry {
  exportId: string;
  exportedAt: string;
  platform: string;
  caption: string;
  hashtags: string[];
  scheduledFor?: string;
  accountHandle: string;
  asset: { storagePath: string };
  notes: string;
}

/**
 * Phase 8 default publishing provider. Avoids any platform automation: it
 * writes a "publish package" (asset reference + caption + hashtags +
 * disclosure + suggested time) to a local export directory, returns a
 * synthetic post id, and lets a human operator post it manually wherever
 * platform terms-of-service require human-in-the-loop publishing.
 *
 * This is the only publishing path enabled by default. Real platform adapters
 * are explicit opt-ins from operators with proper authorization.
 */
export class ManualExportPublishingProvider implements PublishingProvider {
  readonly capability = 'publishing' as const;
  readonly vendor = 'manual-export';
  readonly platform: string;
  private readonly exportDir: string;

  constructor(options: ManualExportPublishingOptions) {
    this.platform = options.platform ?? 'manual-export';
    this.exportDir = options.exportDir;
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: [`${this.platform}-export`],
      maxConcurrent: 8,
      notes:
        'Writes a publish package to disk for manual posting. No platform automation; safe default.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      await mkdir(this.exportDir, { recursive: true });
      return { healthy: true, checkedAt: new Date().toISOString() };
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async publishPost(input: PublishPostInput): Promise<ProviderResult<PublishPostOutput>> {
    const exportId = newPrefixedId('exp');
    const tenantDir = join(this.exportDir, input.context.tenantId);
    await mkdir(tenantDir, { recursive: true });
    const manifest: ManifestEntry = {
      exportId,
      exportedAt: new Date().toISOString(),
      platform: this.platform,
      caption: input.caption,
      hashtags: input.hashtags,
      ...(input.scheduledFor !== undefined && { scheduledFor: input.scheduledFor }),
      accountHandle: input.accountId,
      asset: { storagePath: input.assetPath },
      notes:
        'Publish manually on the target platform respecting its terms of service. ' +
        'Disclosure must be present in caption when persona is AI-generated.',
    };
    const manifestPath = join(tenantDir, `${exportId}.json`);
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    return {
      data: {
        platformPostId: exportId,
        postedAt: manifest.exportedAt,
        permalink: `file://${manifestPath}`,
      },
      telemetry: {
        vendor: this.vendor,
        model: `${this.platform}-export`,
        latencyMs: 0,
        costUSD: 0,
        inputUnits: 1,
        outputUnits: 1,
        unitType: 'calls',
      },
    };
  }

  async getPostStatus(_input: GetPostStatusInput): Promise<ProviderResult<GetPostStatusOutput>> {
    return {
      data: { status: 'pending', detail: 'Manual export awaiting operator action.' },
      telemetry: {
        vendor: this.vendor,
        model: `${this.platform}-export`,
        latencyMs: 0,
        costUSD: 0,
        inputUnits: 1,
        outputUnits: 1,
        unitType: 'calls',
      },
    };
  }
}
