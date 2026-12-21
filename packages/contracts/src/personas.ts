import { z } from 'zod';

export const reviewModeSchema = z.enum(['auto', 'auto-if-confident', 'manual', 'block']);

export const reviewPolicySchema = z
  .object({
    image: reviewModeSchema.optional(),
    video: reviewModeSchema.optional(),
    voice: reviewModeSchema.optional(),
    script: reviewModeSchema.optional(),
    composite: reviewModeSchema.optional(),
    publishing: reviewModeSchema.optional(),
  })
  .strict();

export const vendorPolicySchema = z
  .object({
    llm: z.object({}).passthrough().optional(),
    image: z.object({}).passthrough().optional(),
    voice: z.object({}).passthrough().optional(),
    video: z.object({}).passthrough().optional(),
  })
  .strict();

export const createPersonaRequest = z
  .object({
    handle: z
      .string()
      .min(2)
      .max(40)
      .regex(/^[a-z0-9_]+$/),
    displayName: z.string().min(1).max(80),
    niche: z.array(z.string().min(1)).max(10).default([]),
    reviewPolicy: reviewPolicySchema.default({}),
    vendorPolicy: vendorPolicySchema.default({}),
    fictionalDisclosure: z.string().max(280).optional(),
  })
  .strict();

export type CreatePersonaRequest = z.infer<typeof createPersonaRequest>;

export const personaResponse = z
  .object({
    id: z.string(),
    tenantId: z.string(),
    handle: z.string(),
    displayName: z.string(),
    niche: z.array(z.string()),
    status: z.enum(['draft', 'active', 'paused', 'retired']),
    activeVersionId: z.string().nullable(),
    reviewPolicy: reviewPolicySchema,
    vendorPolicy: vendorPolicySchema,
    fictionalDisclosure: z.string().optional(),
    createdAt: z.string(),
  })
  .strict();

export type PersonaResponse = z.infer<typeof personaResponse>;
