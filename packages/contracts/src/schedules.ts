import { z } from 'zod';

export const createScheduleRequest = z
  .object({
    accountId: z.string(),
    assetId: z.string(),
    caption: z.string().max(2200),
    hashtags: z.array(z.string()).max(30).default([]),
    scheduledFor: z.string().datetime(),
  })
  .strict();

export type CreateScheduleRequest = z.infer<typeof createScheduleRequest>;

export const scheduleResponse = z
  .object({
    id: z.string(),
    accountId: z.string(),
    assetId: z.string(),
    caption: z.string(),
    hashtags: z.array(z.string()),
    scheduledFor: z.string(),
    status: z.enum(['pending', 'publishing', 'published', 'failed', 'cancelled']),
    createdAt: z.string(),
  })
  .strict();

export type ScheduleResponse = z.infer<typeof scheduleResponse>;
