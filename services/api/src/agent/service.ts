import { runAgentLoop, type AgentLoopResult, type TraceEntry } from '@aivg/agent';
import {
  ApiClient,
  createTools,
  describeTools,
  levelAllows,
  type ToolLevel,
} from '@aivg/agent-tools';
import { newPrefixedId } from '@aivg/core';
import type { AgentLimits, AgentRun, AgentStep, TenantId } from '@aivg/domain';
import type { LLMProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';

/** Sends a request to the app itself, without going through the network. */
export type InProcessFetch = typeof fetch;

export interface AgentServiceOptions {
  runtime: Runtime;
  /** Reaches the routes of this app. The agent's tools call them through it. */
  fetch: InProcessFetch;
  /** The key the agent's requests carry. See `ApiKeys.agent`. */
  agentKey: string;
  /** Time between two looks at a job. The tests shorten it. */
  pollIntervalMs?: number;
}

export interface StartRunInput {
  tenantId: TenantId;
  /** Who asked for the run, for the audit log. */
  startedBy: string;
  goal: string;
  /** A request can ask for less than the app allows, never for more. */
  level?: ToolLevel;
  maxSteps?: number;
  maxCostUSD?: number;
  maxDurationSec?: number;
}

/**
 * Runs the agent inside the app: a model works on a goal by calling the same
 * tools the MCP server offers, through the same routes, with the role of an
 * operator.
 *
 * Every model call goes through the router, so it is retried, recorded and
 * paid for like any other. Every step is written to the trace of the run as
 * it happens. A run stops at its limits, and a person can cancel it.
 */
export class AgentService {
  private readonly rt: Runtime;
  private readonly active = new Map<string, { abort: AbortController; done: Promise<void> }>();

  constructor(private readonly options: AgentServiceOptions) {
    this.rt = options.runtime;
  }

  /** What the app is configured to allow. */
  get limits(): AgentLimits {
    const { config } = this.rt;
    return {
      maxSteps: config.AGENT_MAX_STEPS,
      maxCostUSD: config.AGENT_MAX_COST_USD,
      maxDurationSec: config.AGENT_MAX_DURATION_SEC,
    };
  }

  /** Create the run and start working on it. Returns at once. */
  async start(input: StartRunInput): Promise<AgentRun> {
    const configured = this.limits;
    const configuredLevel = this.rt.config.AGENT_LEVEL;
    const level =
      input.level !== undefined && levelAllows(configuredLevel, input.level)
        ? input.level
        : configuredLevel;
    const now = new Date().toISOString();
    const run: AgentRun = {
      id: newPrefixedId('ar'),
      tenantId: input.tenantId,
      goal: input.goal,
      status: 'running',
      level,
      limits: {
        maxSteps: Math.min(input.maxSteps ?? configured.maxSteps, configured.maxSteps),
        maxCostUSD: Math.min(input.maxCostUSD ?? configured.maxCostUSD, configured.maxCostUSD),
        maxDurationSec: Math.min(
          input.maxDurationSec ?? configured.maxDurationSec,
          configured.maxDurationSec,
        ),
      },
      stepsUsed: 0,
      costUSD: 0,
      inputTokens: 0,
      outputTokens: 0,
      startedAt: now,
      createdAt: now,
    };
    await this.rt.persistence.agentRuns.create(run);
    await this.rt.pipeline.audit(
      run.tenantId,
      input.startedBy,
      'agent.run_started',
      'AgentRun',
      run.id,
      { level: run.level, limits: run.limits },
    );

    const abort = new AbortController();
    const done = this.execute(run, abort.signal).finally(() => this.active.delete(run.id));
    this.active.set(run.id, { abort, done });
    return run;
  }

  /**
   * Ask a run to stop. It ends before its next step; a job it already
   * started keeps going. Returns false when the run is not running here.
   */
  cancel(runId: string): boolean {
    const entry = this.active.get(runId);
    if (!entry) return false;
    entry.abort.abort();
    return true;
  }

  /** Resolves when the run has ended and its last state is stored. */
  async wait(runId: string): Promise<void> {
    await this.active.get(runId)?.done;
  }

  /** Cancel every run and wait for them to end. Called when the app stops. */
  async stop(): Promise<void> {
    const entries = [...this.active.values()];
    for (const entry of entries) entry.abort.abort();
    await Promise.all(entries.map((entry) => entry.done));
  }

  /**
   * A run that is still marked as running when the app starts was cut short
   * by a restart: nothing is working on it any more. Say so.
   */
  async markInterrupted(): Promise<number> {
    const stale = await this.rt.persistence.agentRuns.listRunning();
    const now = new Date().toISOString();
    for (const run of stale) {
      if (this.active.has(run.id)) continue;
      await this.rt.persistence.agentRuns.update({
        ...run,
        status: 'interrupted',
        stopDetail: 'The app restarted while this run was working.',
        finishedAt: now,
        updatedAt: now,
      });
    }
    return stale.length;
  }

  private async execute(run: AgentRun, signal: AbortSignal): Promise<void> {
    const { config, persistence, logger } = this.rt;
    let current = run;
    let index = 0;

    const save = async (changes: Partial<AgentRun>): Promise<void> => {
      current = { ...current, ...changes, updatedAt: new Date().toISOString() };
      await persistence.agentRuns.update(current);
    };

    let outcome: AgentLoopResult;
    try {
      const api = new ApiClient({
        // The address is never used: the requests go straight to the routes.
        apiUrl: 'http://app.internal',
        apiKey: this.options.agentKey,
        fetch: this.options.fetch,
      });
      const tools = createTools(api, {
        level: run.level as ToolLevel,
        maxWaitSec: config.AGENT_MAX_WAIT_SEC,
        ...(this.options.pollIntervalMs !== undefined && {
          pollIntervalMs: this.options.pollIntervalMs,
        }),
        ...(config.AGENT_VOICE_SAMPLES_DIR !== undefined && {
          voiceSamplesDir: config.AGENT_VOICE_SAMPLES_DIR,
        }),
      });
      const prompt = await this.rt.prompts.render(
        'agent.run',
        { toolGuide: describeTools(tools), goal: run.goal },
        { tenantId: run.tenantId },
      );

      outcome = await runAgentLoop({
        ...(prompt.systemPrompt !== undefined && { systemPrompt: prompt.systemPrompt }),
        goal: prompt.rendered,
        tools,
        limits: run.limits,
        signal,
        chat: (request) =>
          this.rt.router.call<LLMProvider, Awaited<ReturnType<LLMProvider['chat']>>['data']>(
            {
              capability: 'llm',
              ...(config.AGENT_LLM_VENDOR !== undefined && { vendor: config.AGENT_LLM_VENDOR }),
              context: {
                tenantId: run.tenantId,
                // Ties the model calls of the run to it.
                pipelineRunId: run.id,
                prompt: {
                  templateId: prompt.templateId,
                  version: prompt.templateVersion,
                  hash: prompt.hash,
                },
              },
            },
            (adapter) =>
              adapter.chat({
                ...request,
                ...(config.AGENT_MODEL !== undefined && { modelHint: config.AGENT_MODEL }),
                context: { tenantId: run.tenantId, pipelineRunId: run.id },
              }),
          ),
        onStep: async (entry: TraceEntry, totals) => {
          const step = {
            ...entry,
            id: newPrefixedId('as'),
            runId: run.id,
            index,
            createdAt: new Date().toISOString(),
          } as AgentStep;
          index += 1;
          await persistence.agentSteps.append(step);
          await save({
            stepsUsed: totals.steps,
            costUSD: totals.costUSD,
            inputTokens: totals.inputTokens,
            outputTokens: totals.outputTokens,
            ...(entry.type === 'model' && { vendor: entry.vendor, model: entry.model }),
          });
        },
      });
    } catch (error: unknown) {
      // The loop reports what the model did. This is the app itself failing.
      const message = error instanceof Error ? error.message : String(error);
      logger.error({ runId: run.id, err: message }, 'agent run failed');
      outcome = {
        status: 'failed',
        result: current.result ?? '',
        stopDetail: `The app failed while running the agent: ${message}`,
        steps: current.stepsUsed,
        costUSD: current.costUSD,
        inputTokens: current.inputTokens,
        outputTokens: current.outputTokens,
      };
    }

    try {
      await save({
        status: outcome.status,
        stepsUsed: outcome.steps,
        costUSD: outcome.costUSD,
        inputTokens: outcome.inputTokens,
        outputTokens: outcome.outputTokens,
        ...(outcome.result !== '' && { result: outcome.result }),
        stopDetail: outcome.stopDetail,
        finishedAt: new Date().toISOString(),
      });
      await this.rt.pipeline.audit(
        run.tenantId,
        'agent',
        outcome.status === 'cancelled' ? 'agent.run_cancelled' : 'agent.run_finished',
        'AgentRun',
        run.id,
        { status: outcome.status, steps: outcome.steps, costUSD: outcome.costUSD },
      );
    } catch (error: unknown) {
      logger.error(
        { runId: run.id, err: error instanceof Error ? error.message : String(error) },
        'could not store the end of an agent run',
      );
    }
  }
}
