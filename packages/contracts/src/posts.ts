import { z } from 'zod';

export const publishPostRequest = z
  .object({
    scheduleId: z.string(),
  })
  .strict();

export type PublishPostRequest = z.infer<typeof publishPostRequest>;

export const publishedPostResponse = z
  .object({
    id: z.string(),
    scheduleId: z.string(),
    platform: z.string(),
    platformPostId: z.string(),
    publishedAt: z.string(),
    permalink: z.string().url(),
    status: z.enum(['publishing', 'published', 'failed']),
  })
  .strict();

export type PublishedPostResponse = z.infer<typeof publishedPostResponse>;
