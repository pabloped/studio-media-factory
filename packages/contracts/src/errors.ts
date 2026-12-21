import { z } from 'zod';

export const problemDetailSchema = z
  .object({
    type: z.string().url(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    code: z.string(),
    issues: z
      .array(
        z.object({
          path: z.string(),
          message: z.string(),
        }),
      )
      .optional(),
  })
  .strict();

export type ProblemDetailResponse = z.infer<typeof problemDetailSchema>;
