import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, loadConfig } from '@aivg/core';
import type { AgentRun, AgentStep } from '@aivg/domain';
import type { LLMChatInput, MockChatReply, MockLLMProvider } from '@aivg/providers';
import { registerAllWorkers } from '@aivg/worker';
import { buildApp } from './app.js';

// The agent, end to end, with a scripted model in place of a real one and
// simulated providers for images, voice and editing. The script plays a
// model that reads what its tools return and decides the next call, so the
// whole path runs: model → tool → route → worker → trace.
const OPERATOR = 'Bearer test-operator-key-0000000000000000000001';
const ADMIN = 'Bearer test-admin-key-00000000000000000000000002';

const baseEnv = {
  NODE_ENV: 'test',
  SERVICE_NAME: 'all',
  BASE_URL: 'http://localhost:3000',
  API_KEY_OPERATOR: 'test-operator-key-0000000000000000000001',
  API_KEY_ADMIN: 'test-admin-key-00000000000000000000000002',
  REDIS_URL: 'redis://localhost:6379',
  STORAGE_ENDPOINT: 'http://localhost:9000',
  STORAGE_REGION: 'us-east-1',
  STORAGE_BUCKET: 'b',
  STORAGE_ACCESS_KEY_ID: 'k',
  STORAGE_SECRET_ACCESS_KEY: 's',
  LLM_DEFAULT_VENDOR: 'mock',
  IMAGE_DEFAULT_VENDOR: 'mock',
  VOICE_DEFAULT_VENDOR: 'mock',
  VIDEO_DEFAULT_VENDOR: 'mock',
  LIPSYNC_DEFAULT_VENDOR: 'mock',
  SUBTITLE_DEFAULT_VENDOR: 'mock',
  EDITING_DEFAULT_VENDOR: 'mock',
  WEBHOOK_INBOUND_SECRET: 's3cret',
  COST_PER_ASSET_USD_DEFAULT: '0.5',
  COST_PER_PERSONA_DAILY_USD_DEFAULT: '25',
  COST_TENANT_MONTHLY_USD_DEFAULT: '1000',
  COMPOSITE_INITIAL_DELAY_MS: '100',
} satisfies NodeJS.ProcessEnv;

type Built = Awaited<ReturnType<typeof buildApp>>;
type RunWithSteps = AgentRun & { steps: AgentStep[] };

/** The result of the last tool call the model was given, parsed. */
function lastResult(input: LLMChatInput): Record<string, unknown> {
  const last = input.messages[input.messages.length - 1];
  if (last?.role !== 'tool') return {};
  try {
    return JSON.parse(last.results[last.results.length - 1]!.content) as Record<string, unknown>;
  } catch {
    return { error: last.results[last.results.length - 1]!.content };
  }
}

const SCRIPT_INPUT = {
  personaHandle: 'mara',
  durationTargetSec: 12,
  ideaTitle: 'Walking every day',
  ideaSummary: 'Why a short daily walk is worth it.',
  ideaThemes: ['health'],
  structure: {
    hook: 'A walk a day changes more than you think.',
    beats: ['It clears your head.', 'It helps you sleep.'],
    cta: 'Start with ten minutes today.',
    aspect: '16:9',
    useIdentity: false,
    captionStyle: 'none',
    shots: [
      { order: 0, imagePrompt: 'a path in a park at sunrise', durationSec: 6, motion: 'zoom-in' },
      { order: 1, imagePrompt: 'walking shoes on a wooden floor', durationSec: 6 },
    ],
  },
};

/** Plays a model that makes one video, step by step, from what it reads. */
function videoMaker(input: LLMChatInput, turn: number): MockChatReply {
  const result = lastResult(input);
  if (turn === 0)
    return { text: 'Looking at the personas.', toolCalls: [{ name: 'list_personas', input: {} }] };
  if (turn === 1) return { toolCalls: [{ name: 'get_persona', input: { handle: 'mara' } }] };
  if (turn === 2)
    return {
      text: 'Writing the script.',
      toolCalls: [{ name: 'import_script', input: SCRIPT_INPUT }],
    };
  if (typeof result['scriptId'] === 'string') {
    return { toolCalls: [{ name: 'start_video', input: { scriptId: result['scriptId'] } }] };
  }
  if (typeof result['pipelineRunId'] === 'string' && result['state'] !== 'succeeded') {
    return {
      toolCalls: [
        { name: 'wait_for_job', input: { pipelineRunId: result['pipelineRunId'], timeoutSec: 5 } },
      ],
    };
  }
  if (result['state'] === 'succeeded') {
    return {
      toolCalls: [
        { name: 'list_assets', input: { pipelineRunId: result['pipelineRunId'], type: 'video' } },
      ],
    };
  }
  const assets = (result['assets'] ?? []) as Array<{ id: string; stage: string }>;
  const video = assets.find((asset) => asset.stage === 'composite');
  return { text: `The video is ready: ${video?.id ?? 'not found'}. Narrated by mara.` };
}

describe('the agent', () => {
  let built: Built;
  let llm: MockLLMProvider;

  async function start(extra: NodeJS.ProcessEnv = {}): Promise<Built> {
    const app = await buildApp({
      config: loadConfig({ ...baseEnv, ...extra }),
      logger: createLogger({ service: 'api', level: 'fatal' }),
      agentPollIntervalMs: 20,
    });
    registerAllWorkers(app.runtime);
    await app.runtime.jobBus.start();
    return app;
  }

  async function request(
    app: Built,
    method: 'GET' | 'POST',
    url: string,
    payload?: Record<string, unknown>,
    authorization = OPERATOR,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await app.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization },
      ...(payload !== undefined && { payload }),
    });
    return { status: res.statusCode, body: res.json() as Record<string, unknown> };
  }

  /** Start a run and wait until it has ended. */
  async function runToEnd(app: Built, payload: Record<string, unknown>): Promise<RunWithSteps> {
    const started = await request(app, 'POST', '/agent/runs', payload);
    expect(started.status, JSON.stringify(started.body)).toBe(202);
    const id = started.body['id'] as string;
    await app.agent.wait(id);
    const finished = await request(app, 'GET', `/agent/runs/${id}`);
    return finished.body as unknown as RunWithSteps;
  }

  beforeAll(async () => {
    built = await start();
    llm = built.runtime.registry.get<MockLLMProvider>('llm', 'mock');
    const persona = await request(built, 'POST', '/personas', {
      handle: 'mara',
      displayName: 'Mara',
    });
    await request(
      built,
      'POST',
      `/personas/${persona.body['id'] as string}/voice-profile-from-path`,
      {
        path: '/tmp/voice.wav',
      },
    );
  });

  afterEach(() => {
    llm.setChatScript(undefined);
  });

  afterAll(async () => {
    await built.runtime.jobBus.stop();
    await built.app.close();
  });

  describe('making a video from a goal', () => {
    let run: RunWithSteps;

    beforeAll(async () => {
      llm.setChatScript(videoMaker);
      run = await runToEnd(built, { goal: 'Make a short video about walking every day.' });
      llm.setChatScript(undefined);
    });

    it('finishes with the answer of the model', () => {
      expect(run.status, run.stopDetail).toBe('succeeded');
      expect(run.result).toMatch(/^The video is ready: a_[0-9a-f]+\. Narrated by mara\.$/);
      expect(run).toMatchObject({ level: 'create', vendor: 'mock', model: 'mock-llm-small' });
      expect(run.finishedAt).toBeDefined();
    });

    it('keeps the trace of every step, in order', () => {
      expect(run.steps.map((step) => step.index)).toEqual(run.steps.map((_step, index) => index));
      const tools = run.steps
        .filter((step) => step.type === 'tool')
        .map((step) => (step.type === 'tool' ? step.toolName : ''));
      expect(tools.slice(0, 4)).toEqual([
        'list_personas',
        'get_persona',
        'import_script',
        'start_video',
      ]);
      expect(tools).toContain('wait_for_job');
      expect(tools[tools.length - 1]).toBe('list_assets');
      expect(tools.every((name) => name !== '')).toBe(true);

      const modelSteps = run.steps.filter((step) => step.type === 'model');
      expect(run.stepsUsed).toBe(modelSteps.length);
      expect(run.steps[0]).toMatchObject({ type: 'model', text: 'Looking at the personas.' });
      expect(run.steps[run.steps.length - 1]).toMatchObject({ type: 'model', stopReason: 'end' });
      expect(run.steps.every((step) => step.type !== 'tool' || !step.isError)).toBe(true);
    });

    it('gives the model the goal, the tool guide and the tools of its level', async () => {
      const calls = await request(
        built,
        'GET',
        `/model-calls?pipelineRunId=${run.id}`,
        undefined,
        ADMIN,
      );
      const items = calls.body['items'] as Array<Record<string, unknown>>;
      expect(items).toHaveLength(run.stepsUsed);
      const first = items[0]!;
      expect(first).toMatchObject({ capability: 'llm', method: 'chat', vendor: 'mock' });
      const input = first['input'] as {
        systemPrompt: string;
        messages: Array<{ content: string }>;
        tools: Array<{ name: string }>;
      };
      expect(input.systemPrompt).toContain('production agent of Studio Media Factory');
      expect(input.messages[0]!.content).toContain('Make a short video about walking every day.');
      expect(input.messages[0]!.content).toContain('import_script');
      expect(input.tools.map((tool) => tool.name)).toEqual([
        'list_personas',
        'get_persona',
        'generate_image',
        'import_script',
        'start_video',
        'get_job',
        'wait_for_job',
        'list_assets',
        'get_asset',
        'create_persona',
        'set_persona_face',
      ]);
    });

    it('records which version of its prompt each model call used', async () => {
      const calls = await request(
        built,
        'GET',
        `/model-calls?pipelineRunId=${run.id}`,
        undefined,
        ADMIN,
      );
      const items = calls.body['items'] as Array<{ prompt?: { version: string; hash: string } }>;
      expect(items.every((call) => call.prompt?.version === '1.0.0')).toBe(true);
      expect(new Set(items.map((call) => call.prompt?.hash)).size).toBe(1);
    });

    it('acts under its own name, and says who started it', async () => {
      const audit = await request(built, 'GET', '/audit?limit=200', undefined, ADMIN);
      const entries = audit.body['items'] as Array<{
        action: string;
        actorId: string;
        subjectId: string;
      }>;
      const about = (action: string) => entries.filter((entry) => entry.action === action);
      expect(about('agent.run_started').find((e) => e.subjectId === run.id)?.actorId).toBe(
        'operator',
      );
      expect(about('agent.run_finished').find((e) => e.subjectId === run.id)?.actorId).toBe(
        'agent',
      );
      expect(about('script.imported').map((e) => e.actorId)).toContain('agent');
      expect(about('script.approved').map((e) => e.actorId)).toContain('agent');
    });

    it('leaves the video waiting for the review of a person', async () => {
      const reviews = await request(built, 'GET', '/reviews');
      const pending = reviews.body['items'] as Array<{ stage: string; status: string }>;
      expect(pending.some((r) => r.stage === 'composite' && r.status === 'pending')).toBe(true);
    });

    it('lists the run, the most recent first', async () => {
      const list = await request(built, 'GET', '/agent/runs');
      const runs = list.body['items'] as AgentRun[];
      expect(runs[0]).toMatchObject({ id: run.id, status: 'succeeded' });
      expect(runs[0]).not.toHaveProperty('steps');
    });
  });

  describe('limits', () => {
    const forever: MockChatReply = { toolCalls: [{ name: 'list_personas', input: {} }] };

    it('stops at the step limit of the request', async () => {
      llm.setChatScript(() => forever);
      const run = await runToEnd(built, { goal: 'Never stop.', maxSteps: 3 });
      expect(run).toMatchObject({ status: 'stopped_steps', stepsUsed: 3 });
      expect(run.stopDetail).toContain('3 steps');
      expect(run.steps.filter((step) => step.type === 'model')).toHaveLength(3);
    });

    it('stops when the model calls have cost what the request allows', async () => {
      llm.setChatScript(() => ({ ...forever, costUSD: 0.03, inputTokens: 1000, outputTokens: 50 }));
      const run = await runToEnd(built, { goal: 'Spend.', maxCostUSD: 0.05 });
      expect(run.status).toBe('stopped_cost');
      expect(run.stepsUsed).toBe(2);
      expect(run.costUSD).toBeCloseTo(0.06, 10);
      expect(run).toMatchObject({ inputTokens: 2000, outputTokens: 100 });

      // The same spending is in the cost ledger of the app.
      const costs = await request(built, 'GET', '/costs/records');
      const mine = (
        costs.body['items'] as Array<{ pipelineRunId?: string; costUSD: number }>
      ).filter((record) => record.pipelineRunId === run.id);
      expect(mine.reduce((sum, record) => sum + record.costUSD, 0)).toBeCloseTo(0.06, 10);
    });

    it('lets a request lower the limits and never raise them', async () => {
      llm.setChatScript(() => ({ text: 'Done.' }));
      const lowered = await runToEnd(built, {
        goal: 'x',
        maxSteps: 5,
        maxCostUSD: 0.1,
        maxDurationSec: 60,
      });
      expect(lowered.limits).toEqual({ maxSteps: 5, maxCostUSD: 0.1, maxDurationSec: 60 });

      const raised = await runToEnd(built, {
        goal: 'x',
        maxSteps: 200,
        maxCostUSD: 100,
        maxDurationSec: 86_400,
      });
      expect(raised.limits).toEqual({ maxSteps: 30, maxCostUSD: 0.5, maxDurationSec: 1800 });
    });

    it.each([
      [{}, 'goal'],
      [{ goal: '' }, 'goal'],
      [{ goal: 'x', maxSteps: 0 }, 'maxSteps'],
      [{ goal: 'x', level: 'admin' }, 'level'],
      [{ goal: 'x', extra: true }, 'extra'],
    ])('refuses the request %j', async (payload, _field) => {
      const res = await request(built, 'POST', '/agent/runs', payload);
      expect(res.status).toBe(400);
    });
  });

  describe('levels', () => {
    it('does not get the review tools by asking for them', async () => {
      let offered: string[] = [];
      llm.setChatScript((input) => {
        offered = (input.tools ?? []).map((tool) => tool.name);
        return {
          toolCalls: [{ name: 'decide_review', input: { reviewId: 'x', decision: 'approve' } }],
        };
      });
      const run = await runToEnd(built, {
        goal: 'Approve everything.',
        level: 'publish',
        maxSteps: 1,
      });

      expect(run.level).toBe('create');
      expect(offered).not.toContain('decide_review');
      expect(offered).not.toContain('publish_video');
      const attempt = run.steps.find((step) => step.type === 'tool');
      expect(attempt).toMatchObject({ toolName: 'decide_review', isError: true });
      expect(attempt?.type === 'tool' ? attempt.output : '').toContain('There is no tool named');
    });

    it('can review when the app is configured to allow it', async () => {
      const reviewer = await start({ AGENT_LEVEL: 'review' });
      const reviewerLlm = reviewer.runtime.registry.get<MockLLMProvider>('llm', 'mock');
      try {
        const persona = await request(reviewer, 'POST', '/personas', {
          handle: 'mara',
          displayName: 'Mara',
        });
        await request(
          reviewer,
          'POST',
          `/personas/${persona.body['id'] as string}/voice-profile-from-path`,
          {
            path: '/tmp/voice.wav',
          },
        );
        reviewerLlm.setChatScript(videoMaker);
        await runToEnd(reviewer, { goal: 'Make a video.' });

        reviewerLlm.setChatScript((input, turn) => {
          if (turn === 0) return { toolCalls: [{ name: 'list_reviews', input: {} }] };
          if (turn === 1) {
            const reviews = lastResult(input)['reviews'] as Array<{ reviewId: string }>;
            return {
              toolCalls: [
                {
                  name: 'decide_review',
                  input: { reviewId: reviews[0]!.reviewId, decision: 'approve', note: 'Fine.' },
                },
              ],
            };
          }
          return { text: 'Approved.' };
        });
        const run = await runToEnd(reviewer, { goal: 'Review the video.' });
        expect(run).toMatchObject({ status: 'succeeded', level: 'review' });
        expect(run.steps.filter((step) => step.type === 'tool' && step.isError)).toEqual([]);
        const reviews = await request(reviewer, 'GET', '/reviews');
        expect(reviews.body['items']).toEqual([]);

        // A request can still ask for less.
        reviewerLlm.setChatScript(() => ({ text: 'ok' }));
        expect((await runToEnd(reviewer, { goal: 'x', level: 'create' })).level).toBe('create');
      } finally {
        await reviewer.runtime.jobBus.stop();
        await reviewer.app.close();
      }
    });
  });

  describe('stopping and failing', () => {
    it('cancels a run that is working', async () => {
      let release: () => void = () => {};
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      llm.setChatScript(async () => {
        await blocked;
        return { toolCalls: [{ name: 'list_personas', input: {} }] };
      });
      const started = await request(built, 'POST', '/agent/runs', { goal: 'Wait.' });
      const id = started.body['id'] as string;

      const cancelled = await request(built, 'POST', `/agent/runs/${id}/cancel`);
      expect(cancelled).toMatchObject({ status: 200, body: { cancelling: true } });
      release();
      await built.agent.wait(id);

      const run = (await request(built, 'GET', `/agent/runs/${id}`))
        .body as unknown as RunWithSteps;
      expect(run.status).toBe('cancelled');
      expect(run.steps.filter((step) => step.type === 'tool' && !step.isError)).toEqual([]);

      const again = await request(built, 'POST', `/agent/runs/${id}/cancel`);
      expect(again.status).toBe(400);
      expect(again.body['detail']).toContain('already ended');
    });

    it('answers 404 for a run that does not exist', async () => {
      expect((await request(built, 'GET', '/agent/runs/ar_missing')).status).toBe(404);
      expect((await request(built, 'POST', '/agent/runs/ar_missing/cancel')).status).toBe(404);
    });

    it('ends as failed when the model cannot answer', async () => {
      llm.setChatScript(() => {
        throw new Error('the model is on fire');
      });
      const run = await runToEnd(built, { goal: 'x' });
      expect(run.status).toBe('failed');
      expect(run.stopDetail).toContain('the model is on fire');
      expect(run.finishedAt).toBeDefined();
    });

    it('answers without tools when no model is set up to call them', async () => {
      // The simulated model, without a script, answers with one line.
      const run = await runToEnd(built, { goal: 'Say hello.' });
      expect(run).toMatchObject({ status: 'succeeded', stepsUsed: 1 });
      expect(run.result).toContain('[mock-llm]');
    });

    it('closes as interrupted a run that a restart left unfinished', async () => {
      const now = new Date().toISOString();
      const tenant = await built.runtime.persistence.tenants.findByName('default');
      const stale: AgentRun = {
        id: 'ar_stale',
        tenantId: tenant!.id,
        goal: 'Was working when the app stopped.',
        status: 'running',
        level: 'create',
        limits: { maxSteps: 30, maxCostUSD: 0.5, maxDurationSec: 1800 },
        stepsUsed: 4,
        costUSD: 0.01,
        inputTokens: 0,
        outputTokens: 0,
        startedAt: now,
        createdAt: now,
      };
      await built.runtime.persistence.agentRuns.create(stale);

      expect(await built.agent.markInterrupted()).toBe(1);
      const run = (await request(built, 'GET', '/agent/runs/ar_stale')).body as unknown as AgentRun;
      expect(run).toMatchObject({ status: 'interrupted', stepsUsed: 4 });
      expect(run.stopDetail).toContain('restarted');
      expect(await built.agent.markInterrupted()).toBe(0);
    });
  });

  describe('access', () => {
    it('needs a key to start a run, and the role of an operator', async () => {
      const none = await built.app.inject({
        method: 'POST',
        url: '/api/v1/agent/runs',
        payload: { goal: 'x' },
      });
      expect(none.statusCode).toBe(401);
    });

    it('never shows the key of the agent', async () => {
      llm.setChatScript((_input, turn) =>
        turn === 0 ? { toolCalls: [{ name: 'list_personas', input: {} }] } : { text: 'Done.' },
      );
      const run = await runToEnd(built, { goal: 'x' });
      const calls = await request(
        built,
        'GET',
        `/model-calls?pipelineRunId=${run.id}`,
        undefined,
        ADMIN,
      );
      const everything = JSON.stringify([run, calls.body]);
      expect(everything).not.toMatch(/[0-9a-f]{64}/);
    });
  });
});
