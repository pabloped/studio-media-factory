import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface PublishPostInput {
  assetPath: string;
  caption: string;
  hashtags: string[];
  scheduledFor?: string;
  accountId: string;
  platformOptions?: Record<string, unknown>;
  context: CallContext;
}

export interface PublishPostOutput {
  platformPostId: string;
  postedAt: string;
  permalink: string;
}

export type PostStatus = 'pending' | 'live' | 'removed' | 'failed';

export interface GetPostStatusInput {
  platformPostId: string;
  accountId: string;
  context: CallContext;
}

export interface GetPostStatusOutput {
  status: PostStatus;
  detail?: string;
}

export interface PublishingProvider extends Adapter {
  readonly capability: 'publishing';
  readonly platform: string;
  publishPost(input: PublishPostInput): Promise<ProviderResult<PublishPostOutput>>;
  getPostStatus(input: GetPostStatusInput): Promise<ProviderResult<GetPostStatusOutput>>;
}
