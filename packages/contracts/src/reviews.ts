import { z } from 'zod';

export const reviewTaskResponse = z
  .object({
    id: z.string(),
    assetId: z.string(),
    stage: z.string(),
    status: z.enum(['pending', 'approved', 'rejected', 'escalated']),
    assignedTo: z.string().optional(),
    decisionAt: z.string().optional(),
    reviewerNote: z.string().optional(),
    createdAt: z.string(),
  })
  .strict();

export type ReviewTaskResponse = z.infer<typeof reviewTaskResponse>;

export const approveReviewRequest = z.object({ note: z.string().max(1000).optional() }).strict();
export const rejectReviewRequest = z
  .object({
    reason: z.string().min(1).max(1000),
    regenerate: z.boolean().default(false),
  })
  .strict();

export type ApproveReviewRequest = z.infer<typeof approveReviewRequest>;
export type RejectReviewRequest = z.infer<typeof rejectReviewRequest>;
