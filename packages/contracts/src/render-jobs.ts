import { z } from 'zod';

export const createRenderJobRequest = z
  .object({
    scriptId: z.string(),
    deliverables: z
      .array(z.enum(['short_video', 'thumbnail', 'subtitle_track', 'square_variant']))
      .min(1),
    /**
     * Optional fixed seed propagated to image generation in this run. Lets
     * you reproduce the exact pipeline output for A/B comparisons.
     */
    seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
  })
  .strict();

export type CreateRenderJobRequest = z.infer<typeof createRenderJobRequest>;

export const renderJobStageStatus = z.enum([
  'queued',
  'running',
  'retrying',
  'succeeded',
  'failed',
  'dead_letter',
  'cancelled',
]);

export const renderJobResponse = z
  .object({
    pipelineRunId: z.string(),
    status: renderJobStageStatus,
    stages: z.array(
      z.object({
        stage: z.string(),
        status: renderJobStageStatus,
        attempts: z.number().int(),
        outputAssetId: z.string().optional(),
      }),
    ),
  })
  .strict();

export type RenderJobResponse = z.infer<typeof renderJobResponse>;
