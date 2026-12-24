import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, loadConfig } from '@aivg/core';
import { registerAllWorkers } from '@aivg/worker';
import { buildApp } from './app.js';

const env = {
  NODE_ENV: 'test',
  SERVICE_NAME: 'all',
  BASE_URL: 'http://localhost:3000',
  API_KEY_OPERATOR: 'test-operator-key-0000000000000000000001',
  API_KEY_ADMIN: 'test-admin-key-00000000000000000000000002',
  // DATABASE_URL intentionally unset — the test runs against in-memory
  // persistence. Setting it would make bootstrap try to connect to
  // Postgres on boot.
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
  // Mock providers complete in milliseconds — keep composite delay
  // short so the integration test doesn't sit on the default 30 s.
  COMPOSITE_INITIAL_DELAY_MS: '100',
} satisfies NodeJS.ProcessEnv;

// The whole slice is daily work, so the operator key has to be enough.
const AUTH = `Bearer ${env.API_KEY_OPERATOR}`;

describe('api end-to-end vertical slice (mocks only)', () => {
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let runtime: Awaited<ReturnType<typeof buildApp>>['runtime'];

  beforeAll(async () => {
    const config = loadConfig(env);
    const logger = createLogger({ service: 'api', level: 'error' });
    const built = await buildApp({ config, logger });
    app = built.app;
    runtime = built.runtime;
    registerAllWorkers(runtime);
    await runtime.jobBus.start();
  });

  afterAll(async () => {
    await runtime.jobBus.stop();
    await app.close();
  });

  async function tick(ms = 50): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
  }

  it('healthz returns ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
  });

  it('rejects unauthenticated writes', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personas',
      payload: { handle: 'x', displayName: 'X' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('runs the full vertical slice end-to-end', async () => {
    const persona = await app.inject({
      method: 'POST',
      url: '/api/v1/personas',
      headers: { authorization: AUTH },
      payload: { handle: 'trail_mara', displayName: 'Mara', niche: ['outdoor'] },
    });
    expect(persona.statusCode).toBe(201);
    const personaId = (persona.json() as { id: string }).id;

    const ideasRes = await app.inject({
      method: 'POST',
      url: '/api/v1/content-ideas',
      headers: { authorization: AUTH },
      payload: { personaId, count: 2, themes: ['mornings'] },
    });
    expect(ideasRes.statusCode).toBe(202);
    await tick(150);
    const ideasList = (await app.inject({
      method: 'GET',
      url: `/api/v1/content-ideas?personaId=${personaId}`,
      headers: { authorization: AUTH },
    }).then((r) => r.json())) as { items: { id: string }[] };
    expect(ideasList.items.length).toBeGreaterThan(0);
    const ideaId = ideasList.items[0]!.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/content-ideas/${ideaId}/approve`,
      headers: { authorization: AUTH },
    });

    const scriptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/scripts',
      headers: { authorization: AUTH },
      payload: { ideaId, durationTargetSec: 30, variants: 1 },
    });
    expect(scriptRes.statusCode).toBe(202);
    await tick(150);

    const scripts = await runtime.persistence.scripts.listByIdea(ideaId);
    expect(scripts.length).toBeGreaterThan(0);
    const scriptId = scripts[0]!.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/scripts/${scriptId}/approve`,
      headers: { authorization: AUTH },
    });

    const renderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/render-jobs',
      headers: { authorization: AUTH },
      payload: { scriptId, deliverables: ['short_video'] },
    });
    expect(renderRes.statusCode).toBe(202);
    await tick(2_500);

    const reviews = await runtime.persistence.reviewTasks.listPending();
    expect(reviews.items.length).toBeGreaterThan(0);
    const reviewId = reviews.items.find((r) => r.stage === 'composite')?.id ?? reviews.items[0]!.id;
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/reviews/${reviewId}/approve`,
      headers: { authorization: AUTH },
      payload: { note: 'looks good' },
    });
    expect(approveRes.statusCode).toBe(200);

    const accountRes = await app.inject({
      method: 'POST',
      url: '/api/v1/publishing-accounts',
      headers: { authorization: AUTH },
      payload: { personaId, platform: 'manual', accountHandle: 'mara' },
    });
    const accountId = (accountRes.json() as { id: string }).id;

    const assets = await runtime.persistence.assets.listByPipelineRun(
      (renderRes.json() as { pipelineRunId: string }).pipelineRunId,
    );
    const composite = assets.find((a) => a.stage === 'composite');
    expect(composite).toBeDefined();

    const scheduleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      headers: { authorization: AUTH },
      payload: {
        accountId,
        assetId: composite!.id,
        caption: 'caption',
        hashtags: ['#mock'],
        scheduledFor: new Date().toISOString(),
      },
    });
    expect(scheduleRes.statusCode).toBe(201);
    const scheduleId = (scheduleRes.json() as { id: string }).id;

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/v1/posts',
      headers: { authorization: AUTH },
      payload: { scheduleId },
    });
    expect(postRes.statusCode).toBe(202);
    await tick(150);

    // Find the published post via the listByAccount path.
    const posts = await runtime.persistence.publishedPosts.listByAccount(accountId);
    expect(posts.items.length).toBe(1);
    const postId = posts.items[0]!.id;

    const analyticsRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analytics/posts/${postId}`,
      headers: { authorization: AUTH },
      payload: {
        metrics: {
          impressions: 1000,
          views: 500,
          watchTimeSec: 1500,
          likes: 40,
          comments: 5,
          shares: 8,
          saves: 2,
          follows: 1,
          conversions: 0,
        },
      },
    });
    expect(analyticsRes.statusCode).toBe(201);

    const optRes = await app.inject({
      method: 'POST',
      url: '/api/v1/optimization/run',
      headers: { authorization: AUTH },
      payload: { personaId, objective: 'views' },
    });
    expect(optRes.statusCode).toBe(202);
    await tick(150);

    const proposals = await runtime.persistence.optimizationProposals.listByPersona(personaId);
    expect(proposals.length).toBeGreaterThan(0);
  }, 15_000);
});
