import { z } from 'zod';

export const agentLevel = z.enum(['create', 'review', 'publish']);

/**
 * Start a run of the agent. The limits and the level can only narrow what the
 * app is configured to allow: a larger value is brought down to the
 * configured one.
 */
export const createAgentRunRequest = z
  .object({
    /** What the agent should do, in plain words. */
    goal: z.string().min(1).max(4000),
    level: agentLevel.optional(),
    maxSteps: z.number().int().min(1).max(200).optional(),
    maxCostUSD: z.number().min(0).max(100).optional(),
    maxDurationSec: z.number().int().min(10).max(86_400).optional(),
  })
  .strict();

export type CreateAgentRunRequest = z.infer<typeof createAgentRunRequest>;
