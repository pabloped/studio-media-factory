import { z } from 'zod';

export const createContentIdeasRequest = z
  .object({
    personaId: z.string(),
    count: z.number().int().min(1).max(100),
    themes: z.array(z.string().min(1)).max(20).default([]),
  })
  .strict();

export type CreateContentIdeasRequest = z.infer<typeof createContentIdeasRequest>;

export const createContentIdeasResponse = z
  .object({
    jobId: z.string(),
    estimatedCount: z.number().int(),
  })
  .strict();

export type CreateContentIdeasResponse = z.infer<typeof createContentIdeasResponse>;

export const contentIdeaResponse = z
  .object({
    id: z.string(),
    personaId: z.string(),
    title: z.string(),
    summary: z.string(),
    themes: z.array(z.string()),
    status: z.enum(['proposed', 'approved', 'rejected', 'used']),
    createdAt: z.string(),
  })
  .strict();

export type ContentIdeaResponse = z.infer<typeof contentIdeaResponse>;
