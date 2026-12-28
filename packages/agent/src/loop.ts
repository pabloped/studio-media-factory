import type { AgentTool } from '@aivg/agent-tools';
import type { AgentLimits, AgentModelStep, AgentRunStatus, AgentToolStep } from '@aivg/domain';
import type {
  LLMChatInput,
  LLMChatMessage,
  LLMChatOutput,
  LLMToolResult,
  ProviderResult,
} from '@aivg/providers';

/** What the loop writes down as it goes: one entry for each thing it did. */
export type TraceEntry = (AgentModelStep | AgentToolStep) & { latencyMs: number };

export interface AgentLoopInput {
  /** The instructions that stay the same for the whole run. */
  systemPrompt?: string;
  /** The first message: what the agent is asked to do. */
  goal: string;
  /** The tools the model may call. */
  tools: readonly AgentTool[];
  limits: AgentLimits;
  /**
   * Ask the model for its next turn. The caller decides which provider
   * answers, and records and pays for the call.
   */
  chat(input: Omit<LLMChatInput, 'context'>): Promise<ProviderResult<LLMChatOutput>>;
  /** Called after each model turn and each tool call, in order. */
  onStep?(entry: TraceEntry, totals: AgentTotals): void | Promise<void>;
  /** Aborting it stops the run before its next step. */
  signal?: AbortSignal;
  /** The current time in milliseconds. The tests replace it. */
  now?(): number;
}

export interface AgentTotals {
  /** How many times the model was asked. */
  steps: number;
  costUSD: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AgentLoopResult extends AgentTotals {
  status: Exclude<AgentRunStatus, 'running' | 'interrupted'>;
  /** The last text the model wrote. */
  result: string;
  /** Why the run ended, for a person to read. */
  stopDetail: string;
  vendor?: string;
  model?: string;
}

/**
 * Run a model in a loop until it finishes the goal or a limit stops it.
 *
 * Each turn the model either answers, which ends the run, or asks for tools.
 * The tools run one after the other, and all their results go back in one
 * message. The conversation only grows: nothing the model has seen is ever
 * changed or removed, so a model that needs its own earlier turns back
 * unchanged always gets them.
 *
 * The limits are checked before each turn of the model. The cost of a call is
 * known only when it returns, so the cost limit can be passed by one call.
 *
 * The loop never throws for something the model did. A failing provider ends
 * the run as `failed`.
 */
export async function runAgentLoop(input: AgentLoopInput): Promise<AgentLoopResult> {
  const now = input.now ?? Date.now;
  const startedAt = now();
  const deadline = startedAt + input.limits.maxDurationSec * 1000;
  const toolsByName = new Map(input.tools.map((tool) => [tool.name, tool]));
  const toolDefinitions = input.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputJsonSchema(),
  }));

  const messages: LLMChatMessage[] = [{ role: 'user', content: input.goal }];
  const totals: AgentTotals = { steps: 0, costUSD: 0, inputTokens: 0, outputTokens: 0 };
  let lastText = '';
  let vendor: string | undefined;
  let model: string | undefined;

  const end = (status: AgentLoopResult['status'], stopDetail: string): AgentLoopResult => ({
    status,
    result: lastText,
    stopDetail,
    ...totals,
    ...(vendor !== undefined && { vendor }),
    ...(model !== undefined && { model }),
  });

  for (;;) {
    if (input.signal?.aborted) return end('cancelled', 'The run was cancelled.');
    if (totals.steps >= input.limits.maxSteps) {
      return end(
        'stopped_steps',
        `The run reached its limit of ${input.limits.maxSteps} steps before the model finished.`,
      );
    }
    if (totals.costUSD >= input.limits.maxCostUSD) {
      return end(
        'stopped_cost',
        `The run reached its spending limit of $${input.limits.maxCostUSD.toFixed(2)}: the model calls cost $${totals.costUSD.toFixed(4)}.`,
      );
    }
    if (now() >= deadline) {
      return end(
        'stopped_time',
        `The run reached its time limit of ${input.limits.maxDurationSec} seconds.`,
      );
    }

    let turn: ProviderResult<LLMChatOutput>;
    const askedAt = now();
    try {
      turn = await input.chat({
        ...(input.systemPrompt !== undefined && { systemPrompt: input.systemPrompt }),
        messages: [...messages],
        tools: toolDefinitions,
      });
    } catch (error: unknown) {
      return end(
        'failed',
        `The model could not be reached: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const { message, stopReason } = turn.data;
    totals.steps += 1;
    totals.costUSD += turn.telemetry.costUSD;
    totals.inputTokens += turn.data.inputTokens;
    totals.outputTokens += turn.data.outputTokens;
    vendor = turn.telemetry.vendor;
    model = turn.data.model;
    if (message.content !== '') lastText = message.content;
    // Tool calls count only when the model stopped in order to make them.
    const toolCalls = stopReason === 'tool_calls' ? (message.toolCalls ?? []) : [];

    await input.onStep?.(
      {
        type: 'model',
        text: message.content,
        toolCalls,
        stopReason,
        vendor: turn.telemetry.vendor,
        model: turn.data.model,
        inputTokens: turn.data.inputTokens,
        outputTokens: turn.data.outputTokens,
        costUSD: turn.telemetry.costUSD,
        latencyMs: now() - askedAt,
      },
      { ...totals },
    );
    messages.push(message);

    if (stopReason === 'end') return end('succeeded', 'The model finished.');
    if (stopReason === 'refusal') return end('refused', 'The model declined the request.');
    if (stopReason === 'max_tokens') {
      return end('failed', 'The answer of the model was cut off by its token limit.');
    }
    if (stopReason !== 'tool_calls' || toolCalls.length === 0) {
      return end('failed', 'The model stopped without an answer and without calling a tool.');
    }

    const results: LLMToolResult[] = [];
    for (const call of toolCalls) {
      const calledAt = now();
      const tool = toolsByName.get(call.name);
      // Every call gets a result, also after a cancel: the conversation must
      // never hold a call without one.
      const outcome = input.signal?.aborted
        ? { ok: false as const, error: 'The run was cancelled before this tool ran.' }
        : tool === undefined
          ? {
              ok: false as const,
              error: `There is no tool named "${call.name}". The tools are: ${[...toolsByName.keys()].join(', ')}.`,
            }
          : await tool.execute(call.input);
      const content = outcome.ok ? JSON.stringify(outcome.data) : outcome.error;
      results.push({
        toolCallId: call.id,
        toolName: call.name,
        content,
        ...(!outcome.ok && { isError: true }),
      });
      await input.onStep?.(
        {
          type: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          input: call.input,
          output: content,
          isError: !outcome.ok,
          latencyMs: now() - calledAt,
        },
        { ...totals },
      );
    }
    messages.push({ role: 'tool', results });
  }
}
