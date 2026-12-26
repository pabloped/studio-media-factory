import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, loadConfig } from '@aivg/core';
import { closeConnection, createScratchDatabase, type ScratchDatabase } from '@aivg/persistence';
import type { MockLLMProvider } from '@aivg/providers';
import { registerAllWorkers } from '@aivg/worker';
import { buildApp } from './app.js';

// The app on a real Postgres: it brings an empty database to its schema when
// it starts, and what it records is still there after it restarts.
//
// Needs TEST_DATABASE_URL (see packages/persistence/src/contract.test.ts).
// CI always sets it.
const TEST_DATABASE_URL = process.env['TEST_DATABASE_URL'];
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

it('runs the Postgres tests in CI', () => {
  if (process.env['CI']) {
    expect(TEST_DATABASE_URL, 'CI must set TEST_DATABASE_URL').toBeTruthy();
  }
});

type Built = Awaited<ReturnType<typeof buildApp>>;

describe.skipIf(!TEST_DATABASE_URL)('the app on Postgres', () => {
  let scratch: ScratchDatabase;
  let built: Built | undefined;

  async function start(extra: NodeJS.ProcessEnv = {}): Promise<Built> {
    const app = await buildApp({
      config: loadConfig({ ...baseEnv, DATABASE_URL: scratch.url, ...extra }),
      logger: createLogger({ service: 'api', level: 'fatal' }),
    });
    registerAllWorkers(app.runtime);
    await app.runtime.jobBus.start();
    built = app;
    return app;
  }

  async function stop(): Promise<void> {
    if (!built) return;
    await built.runtime.jobBus.stop();
    await built.app.close();
    await closeConnection();
    built = undefined;
  }

  async function call<T>(
    method: 'GET' | 'POST',
    url: string,
    payload?: Record<string, unknown>,
    authorization = OPERATOR,
  ): Promise<T> {
    const res = await built!.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization },
      ...(payload !== undefined && { payload }),
    });
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
    return res.json() as T;
  }

  beforeAll(async () => {
    // An empty database: the app has to create the tables itself.
    scratch = await createScratchDatabase(TEST_DATABASE_URL!, { migrate: false });
  }, 60_000);

  afterAll(async () => {
    await stop();
    await scratch.drop();
  });

  let personaId: string;
  let pipelineRunId: string;
  let counts: Record<string, number>;

  it('creates its tables when it starts on an empty database', async () => {
    await start();
    const templates = await call<Array<{ id: string; name: string }>>('GET', '/prompts');
    expect(templates.length).toBeGreaterThan(0);
  });

  it('says in its readiness answer that the records are in Postgres', async () => {
    const ready = await built!.app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().checks.persistence).toEqual({ healthy: true, detail: 'postgres' });
  });

  it('produces a video, with everything it records going to the database', async () => {
    const persona = await call<{ id: string }>('POST', '/personas', {
      handle: 'mara',
      displayName: 'Mara',
    });
    personaId = persona.id;
    await call('POST', `/personas/${personaId}/voice-profile-from-path`, { path: '/tmp/v.wav' });

    const imported = await call<{ scriptId: string }>('POST', '/scripts/import', {
      personaHandle: 'mara',
      durationTargetSec: 12,
      ideaTitle: 'Walking',
      ideaSummary: 'Why to walk every day.',
      structure: {
        hook: 'A walk a day.',
        beats: ['It clears your head.'],
        cta: 'Start today.',
        captionStyle: 'none',
        useIdentity: false,
        shots: [
          { order: 0, imagePrompt: 'a park', durationSec: 6, motion: 'zoom-in' },
          { order: 1, imagePrompt: 'shoes', durationSec: 6 },
        ],
      },
    });
    await call('POST', `/scripts/${imported.scriptId}/approve`);
    const started = await call<{ pipelineRunId: string }>('POST', '/render-jobs', {
      scriptId: imported.scriptId,
      deliverables: ['short_video'],
    });
    pipelineRunId = started.pipelineRunId;

    let stages: Array<{ stage: string; status: string }> = [];
    for (let i = 0; i < 100; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      stages = (await call<{ stages: typeof stages }>('GET', `/render-jobs/${pipelineRunId}`))
        .stages;
      if (stages.some((s) => s.stage === 'composite' && s.status === 'succeeded')) break;
    }
    expect(stages).toContainEqual(
      expect.objectContaining({ stage: 'composite', status: 'succeeded' }),
    );
    // The records are written just after each call returns.
    await new Promise((r) => setTimeout(r, 200));

    const reviews = await call<{ items: Array<{ stage: string }> }>('GET', '/reviews');
    const audit = await call<{ items: Array<{ action: string; actorId: string }> }>(
      'GET',
      '/audit',
      undefined,
      ADMIN,
    );
    const costs = await call<{ items: unknown[] }>('GET', '/costs/records');
    const modelCalls = await call<{ items: Array<{ capability: string; method: string }> }>(
      'GET',
      `/model-calls?pipelineRunId=${pipelineRunId}`,
      undefined,
      ADMIN,
    );

    expect(reviews.items.some((r) => r.stage === 'composite')).toBe(true);
    expect(audit.items.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'persona.created',
        'script.imported',
        'script.approved',
        'asset.generated',
      ]),
    );
    expect(audit.items.find((e) => e.action === 'script.imported')?.actorId).toBe('operator');
    expect(costs.items.length).toBeGreaterThan(0);
    expect(modelCalls.items.map((c) => c.capability)).toEqual(
      expect.arrayContaining(['image', 'voice', 'editing']),
    );

    counts = {
      reviews: reviews.items.length,
      audit: audit.items.length,
      costs: costs.items.length,
      modelCalls: modelCalls.items.length,
      templates: (await call<unknown[]>('GET', '/prompts')).length,
    };
  });

  it('still has every record after a restart, and creates nothing twice', async () => {
    await stop();
    await start();

    const personas = await call<{ items: Array<{ id: string }> }>('GET', '/personas');
    expect(personas.items.map((p) => p.id)).toEqual([personaId]);

    const after = {
      reviews: (await call<{ items: unknown[] }>('GET', '/reviews')).items.length,
      audit: (await call<{ items: unknown[] }>('GET', '/audit', undefined, ADMIN)).items.length,
      costs: (await call<{ items: unknown[] }>('GET', '/costs/records')).items.length,
      modelCalls: (
        await call<{ items: unknown[] }>(
          'GET',
          `/model-calls?pipelineRunId=${pipelineRunId}`,
          undefined,
          ADMIN,
        )
      ).items.length,
      templates: (await call<unknown[]>('GET', '/prompts')).length,
    };
    expect(after).toEqual(counts);

    // The built-in prompts keep their version: a restart does not add one.
    const templates = await call<Array<{ id: string }>>('GET', '/prompts');
    for (const template of templates) {
      const versions = await call<Array<{ version: string; status: string }>>(
        'GET',
        `/prompts/${template.id}/versions`,
      );
      expect(versions).toEqual([expect.objectContaining({ version: '1.0.0', status: 'active' })]);
    }
  });

  it('keeps an agent run and its trace across a restart', async () => {
    const llm = built!.runtime.registry.get<MockLLMProvider>('llm', 'mock');
    llm.setChatScript((_input, turn) =>
      turn === 0
        ? { text: 'Looking.', toolCalls: [{ name: 'list_personas', input: {} }] }
        : { text: 'There is one persona: mara.' },
    );
    const started = await call<{ id: string }>('POST', '/agent/runs', {
      goal: 'Which personas exist?',
    });
    await built!.agent.wait(started.id);
    const before = await call<Record<string, unknown>>('GET', `/agent/runs/${started.id}`);
    expect(before).toMatchObject({ status: 'succeeded', result: 'There is one persona: mara.' });
    expect(before['steps']).toHaveLength(3);

    await stop();
    await start();

    expect(await call('GET', `/agent/runs/${started.id}`)).toEqual(before);
    const runs = await call<{ items: Array<{ id: string }> }>('GET', '/agent/runs');
    expect(runs.items.map((r) => r.id)).toEqual([started.id]);
    const calls = await call<{ items: unknown[] }>(
      'GET',
      `/model-calls?pipelineRunId=${started.id}`,
      undefined,
      ADMIN,
    );
    expect(calls.items).toHaveLength(2);
  });

  it('lets an administrator add a prompt version, once per number', async () => {
    const [template] = await call<Array<{ id: string }>>('GET', '/prompts');
    const body = { version: '2.0.0', userTemplate: 'Write about {{topic}}.', variableSchema: {} };
    const created = await call<{ id: string; status: string }>(
      'POST',
      `/prompts/${template!.id}/versions`,
      body,
      ADMIN,
    );
    expect(created.status).toBe('draft');

    const again = await built!.app.inject({
      method: 'POST',
      url: `/api/v1/prompts/${template!.id}/versions`,
      headers: { authorization: ADMIN },
      payload: body,
    });
    expect(again.statusCode).toBe(400);
    expect(again.json()).toMatchObject({ detail: expect.stringContaining('already exists') });

    const missing = await built!.app.inject({
      method: 'POST',
      url: '/api/v1/prompts/pt_missing/versions',
      headers: { authorization: ADMIN },
      payload: body,
    });
    expect(missing.statusCode).toBe(404);

    await call('POST', `/prompts/versions/${created.id}/activate`, undefined, ADMIN);
    const versions = await call<Array<{ version: string; status: string }>>(
      'GET',
      `/prompts/${template!.id}/versions`,
    );
    expect(versions.map((v) => [v.version, v.status])).toEqual([
      ['1.0.0', 'deprecated'],
      ['2.0.0', 'active'],
    ]);
  });

  it('does not touch the schema when it is told not to', async () => {
    await stop();
    const empty = await createScratchDatabase(TEST_DATABASE_URL!, { migrate: false });
    try {
      await expect(
        buildApp({
          config: loadConfig({
            ...baseEnv,
            DATABASE_URL: empty.url,
            DATABASE_AUTO_MIGRATE: 'false',
          }),
          logger: createLogger({ service: 'api', level: 'fatal' }),
        }),
      ).rejects.toThrow(/tenants/);
    } finally {
      await closeConnection();
      await empty.drop();
    }
  });
});
