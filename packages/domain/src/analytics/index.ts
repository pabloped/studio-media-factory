import type {
  AnalyticsSnapshotId,
  AuditMeta,
  PublishedPostId,
} from '../shared/index.js';

export interface AnalyticsMetrics {
  impressions: number;
  views: number;
  watchTimeSec: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  follows: number;
  conversions: number;
}

export interface AnalyticsSnapshot extends AuditMeta {
  id: AnalyticsSnapshotId;
  postId: PublishedPostId;
  capturedAt: string;
  metrics: AnalyticsMetrics;
  raw: Record<string, unknown>;
}
