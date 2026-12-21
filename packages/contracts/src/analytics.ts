import { z } from 'zod';

export const analyticsMetricsSchema = z
  .object({
    impressions: z.number().int().nonnegative(),
    views: z.number().int().nonnegative(),
    watchTimeSec: z.number().int().nonnegative(),
    likes: z.number().int().nonnegative(),
    comments: z.number().int().nonnegative(),
    shares: z.number().int().nonnegative(),
    saves: z.number().int().nonnegative(),
    follows: z.number().int().nonnegative(),
    conversions: z.number().int().nonnegative(),
  })
  .strict();

export type AnalyticsMetricsContract = z.infer<typeof analyticsMetricsSchema>;

export const analyticsSnapshotResponse = z
  .object({
    id: z.string(),
    postId: z.string(),
    capturedAt: z.string(),
    metrics: analyticsMetricsSchema,
  })
  .strict();

export type AnalyticsSnapshotResponse = z.infer<typeof analyticsSnapshotResponse>;

export const personaRollupResponse = z
  .object({
    period: z.string(),
    totals: analyticsMetricsSchema,
    byPlatform: z.array(
      z.object({
        platform: z.string(),
        metrics: analyticsMetricsSchema,
      }),
    ),
  })
  .strict();

export type PersonaRollupResponse = z.infer<typeof personaRollupResponse>;
