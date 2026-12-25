import type { AuditMeta, TenantId } from '../shared/index.js';

/**
 * How a run ended, or `running` while it has not.
 *
 * - `succeeded`: the model finished and gave its answer.
 * - `failed`: the model or the app failed; `stopDetail` says how.
 * - `refused`: the model declined the goal.
 * - `stopped_steps`, `stopped_cost`, `stopped_time`: a limit was reached.
 * - `cancelled`: a person stopped it.
 * - `interrupted`: the app restarted while it was running.
 */
export type AgentRunStatus =
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'refused'
  | 'stopped_steps'
  | 'stopped_cost'
  | 'stopped_time'
  | 'cancelled'
  | 'interrupted';

/** The limits a run works within. Reaching one stops it. */
export interface AgentLimits {
  /** How many times the model may be asked. */
  maxSteps: number;
  /** How much the model calls may cost in total, in USD. */
  maxCostUSD: number;
  /** How long the run may last, in seconds. */
  maxDurationSec: number;
}

/**
 * One piece of work given to the agent: a goal in plain words, which a model
 * works on by calling tools until it is done or a limit stops it.
 */
export interface AgentRun extends AuditMeta {
  id: string;
  tenantId: TenantId;
  goal: string;
  status: AgentRunStatus;
  /** Which tools the run was given: `create`, `review` or `publish`. */
  level: string;
  limits: AgentLimits;
  /** Model calls made so far. */
  stepsUsed: number;
  costUSD: number;
  inputTokens: number;
  outputTokens: number;
  /** The provider and the model that answered, once the first call returned. */
  vendor?: string;
  model?: string;
  /** The last answer of the model. */
  result?: string;
  /** Why the run ended, for a person to read. */
  stopDetail?: string;
  startedAt: string;
  finishedAt?: string;
}

/** A turn of the model: what it said and the tools it asked for. */
export interface AgentModelStep {
  type: 'model';
  text: string;
  toolCalls: Array<{ id: string; name: string; input: Record<string, unknown> }>;
  stopReason: string;
  vendor: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUSD: number;
}

/** A tool the model asked for, and what it returned. */
export interface AgentToolStep {
  type: 'tool';
  toolCallId: string;
  toolName: string;
  input: Record<string, unknown>;
  /** What the tool returned, as the model saw it. */
  output: string;
  isError: boolean;
}

/** One entry of the trace of a run. Entries are numbered from 0, in order. */
export type AgentStep = (AgentModelStep | AgentToolStep) & {
  id: string;
  runId: string;
  index: number;
  latencyMs: number;
  createdAt: string;
};
