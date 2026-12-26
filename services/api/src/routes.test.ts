import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, loadConfig } from '@aivg/core';
import { registerAllWorkers } from '@aivg/worker';
import { buildApp } from './app.js';

// What each route refuses, and what it answers when the thing it is asked
// about does not exist. The whole happy path is in app.test.ts.
const OPERATOR = 'Bearer test-operator-key-0000000000000000000001';
const ADMIN = 'Bearer test-admin-key-00000000000000000000000002';

const env = {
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

describe('API routes: what they refuse', () => {
  let built: Built;
  let personaId: string;

  async function call(
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    payload?: unknown,
    authorization = OPERATOR,
  ): Promise<{ status: number; body: Record<string, unknown>; type: string }> {
    const res = await built.app.inject({
      method,
      url,
      headers: { authorization },
      ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
    });
    let body: Record<string, unknown> = {};
    try {
      body = res.json() as Record<string, unknown>;
    } catch {
      // An answer without a body.
    }
    return { status: res.statusCode, body, type: String(res.headers['content-type'] ?? '') };
  }
  const api = (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: unknown, auth?: string) =>
    call(method, `/api/v1${path}`, payload, auth);

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  beforeAll(async () => {
    built = await buildApp({
      config: loadConfig(env),
      logger: createLogger({ service: 'api', level: 'fatal' }),
    });
    registerAllWorkers(built.runtime);
    await built.runtime.jobBus.start();
    const persona = await api('POST', '/personas', { handle: 'mara', displayName: 'Mara' });
    personaId = persona.body['id'] as string;
  });

  afterAll(async () => {
    await built.runtime.jobBus.stop();
    await built.app.close();
  });

  describe('health', () => {
    it('answers without a key', async () => {
      const health = await built.app.inject({ method: 'GET', url: '/healthz' });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', service: 'api' });
      const ready = await built.app.inject({ method: 'GET', url: '/readyz' });
      expect(ready.statusCode).toBe(200);
      // These tests keep their records in memory, and the route says so.
      expect(ready.json().checks.persistence).toEqual({ healthy: true, detail: 'in-memory' });
    });

    it('gives every answer a correlation id, and keeps the one it was sent', async () => {
      const fresh = await built.app.inject({ method: 'GET', url: '/healthz' });
      expect(String(fresh.headers['x-correlation-id'])).toMatch(/^[0-9a-f-]{36}$/);
      const kept = await built.app.inject({
        method: 'GET',
        url: '/healthz',
        headers: { 'x-correlation-id': 'my-id-1' },
      });
      expect(kept.headers['x-correlation-id']).toBe('my-id-1');
    });

    it('answers an unknown path with 404', async () => {
      expect((await api('GET', '/no-such-route')).status).toBe(404);
    });
  });

  describe('errors', () => {
    it('answers every error as a problem with a status, a code and a detail', async () => {
      const cases = [
        await api('GET', '/personas/p_missing'),
        await api('POST', '/personas', { handle: 'BAD HANDLE', displayName: 'x' }),
        await api('GET', '/audit'),
        await call('GET', '/api/v1/personas', undefined, 'Bearer wrong'),
      ];
      expect(cases.map((c) => c.status)).toEqual([404, 400, 403, 401]);
      for (const res of cases) {
        expect(res.type).toContain('application/problem+json');
        expect(res.body).toMatchObject({ status: res.status });
        expect(typeof res.body['detail']).toBe('string');
        expect(typeof res.body['code']).toBe('string');
      }
    });

    it('names each field that is wrong in a request it refuses', async () => {
      const persona = await api('POST', '/personas', { handle: 'BAD HANDLE', niche: 'travel' });
      expect(persona.status).toBe(400);
      const paths = (persona.body['issues'] as Array<{ path: string; message: string }>).map(
        (issue) => issue.path,
      );
      expect(paths.sort()).toEqual(['displayName', 'handle', 'niche']);

      const script = await api('POST', '/scripts/import', {
        personaHandle: 'mara',
        durationTargetSec: 10,
        ideaTitle: 'T',
        structure: {
          hook: 'h',
          beats: ['b'],
          cta: 'c',
          shots: [{ order: 0, imagePrompt: '', durationSec: 5 }],
        },
      });
      expect(script.status).toBe(400);
      expect(script.body['issues']).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'ideaSummary' }),
          expect.objectContaining({ path: 'structure.shots.0.imagePrompt' }),
        ]),
      );
    });

    it.each([
      ['/personas/p_x/voice-profile-from-path', { path: 42 }, 'path'],
      ['/personas/p_x/visual-identity', { referenceAssetIds: [] }, 'referenceAssetIds'],
      ['/personas/p_x/visual-identity-from-paths', { paths: 'not a list' }, 'paths'],
      ['/publishing-accounts', { personaId: 1 }, 'personaId'],
      ['/optimization/run', {}, 'personaId'],
    ])('answers 400, not 500, to an invalid body for %s', async (path, payload, field) => {
      const res = await api('POST', path, payload);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'Validation', detail: 'Invalid request' });
      expect((res.body['issues'] as Array<{ path: string }>).map((issue) => issue.path)).toContain(
        field,
      );
    });

    it('does not show the inside of the app in any error', async () => {
      const refused = await api('POST', '/personas', { handle: 1 });
      const missing = await api('GET', '/personas/p_missing');
      for (const res of [refused, missing]) {
        expect(JSON.stringify(res.body)).not.toMatch(/node_modules|\.ts:\d+|at async|ZodError/);
      }
    });
  });

  describe('personas', () => {
    it.each([
      [{ displayName: 'No handle' }],
      [{ handle: 'x', displayName: 'Too short a handle' }],
      [{ handle: 'Has-Dash', displayName: 'x' }],
      [{ handle: 'ok_handle' }],
      [{ handle: 'ok_handle', displayName: 'x', niche: Array.from({ length: 11 }, () => 'n') }],
      [{ handle: 'ok_handle', displayName: 'x', unknownField: true }],
    ])('refuses to create one from %j', async (payload) => {
      expect((await api('POST', '/personas', payload)).status).toBe(400);
    });

    it('refuses a handle that is taken', async () => {
      const res = await api('POST', '/personas', { handle: 'mara', displayName: 'Another' });
      expect(res.status).toBe(400);
      expect(res.body['detail']).toContain('already in use');
    });

    it('creates one as a draft and activates it', async () => {
      const created = await api('POST', '/personas', { handle: 'nova', displayName: 'Nova' });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ status: 'draft', niche: [], activeVersionId: null });
      const id = created.body['id'] as string;
      expect((await api('POST', `/personas/${id}/activate`)).body['status']).toBe('active');
      expect((await api('GET', `/personas/${id}`)).body['status']).toBe('active');
    });

    it('answers 404 for a persona, a face or a voice that does not exist', async () => {
      for (const path of [
        '/personas/p_missing',
        '/personas/p_missing/visual-identity',
        '/personas/p_missing/voice-profile',
        `/personas/${personaId}/visual-identity`,
        `/personas/${personaId}/voice-profile`,
      ]) {
        expect((await api('GET', path)).status, path).toBe(404);
      }
      expect((await api('POST', '/personas/p_missing/activate')).status).toBe(404);
    });

    it('accepts as a face only images of the same tenant', async () => {
      const none = await api('POST', `/personas/${personaId}/visual-identity`, {
        referenceAssetIds: [],
      });
      expect(none.status).toBe(400);
      const unknown = await api('POST', `/personas/${personaId}/visual-identity`, {
        referenceAssetIds: ['a_missing'],
      });
      expect(unknown.status).toBe(404);
      const roles = await api('POST', `/personas/${personaId}/visual-identity`, {
        referenceAssetIds: ['a_1', 'a_2'],
        referenceRoles: ['face'],
      });
      expect(roles.status).toBe(400);
      expect(JSON.stringify(roles.body['issues'])).toContain('same length');
    });
  });

  describe('images, ideas and scripts', () => {
    it.each([
      [{ prompt: 'no persona' }],
      [{ personaId: 'p', prompt: '' }],
      [{ personaId: 'p', prompt: 'x'.repeat(2001) }],
      [{ personaId: 'p', prompt: 'x', count: 0 }],
      [{ personaId: 'p', prompt: 'x', count: 9 }],
      [{ personaId: 'p', prompt: 'x', aspect: '21:9' }],
      [{ personaId: 'p', prompt: 'x', seed: -1 }],
      [{ personaId: 'p', prompt: 'x', negativePrompt: '' }],
    ])('refuses the image request %j', async (payload) => {
      expect((await api('POST', '/assets/image', payload)).status).toBe(400);
    });

    it('answers 404 for an image of a persona that does not exist', async () => {
      const res = await api('POST', '/assets/image', { personaId: 'p_missing', prompt: 'x' });
      expect(res.status).toBe(404);
    });

    it('needs a run to list assets, and answers 404 for an unknown asset', async () => {
      expect((await api('GET', '/assets')).status).toBe(400);
      expect((await api('GET', '/assets?pipelineRunId=r_missing')).body).toEqual({ items: [] });
      expect((await api('GET', '/assets/a_missing')).status).toBe(404);
    });

    it('says why the last attempt of a job failed, cut to a readable length', async () => {
      const started = await api('POST', '/assets/image', { personaId, prompt: 'a door', count: 1 });
      const run = started.body['pipelineRunId'] as string;
      await settle();
      const [job] = await built.runtime.persistence.renderJobs.listByPipelineRun(run);
      await built.runtime.pipeline.markRetrying(job!.id, {
        message: `ffmpeg failed: ${'x'.repeat(900)}`,
        class: 'Transient',
      });

      const answer = await api('GET', `/render-jobs/${run}`);
      const stage = (answer.body['stages'] as Array<Record<string, unknown>>).find(
        (s) => s['stage'] === job!.stage,
      );
      expect(stage?.['status']).toBe('retrying');
      const error = stage?.['lastError'] as { message: string; attemptedAt: string };
      expect(error.message.startsWith('ffmpeg failed: xxx')).toBe(true);
      expect(error.message).toHaveLength(500);
      expect(Number.isNaN(Date.parse(error.attemptedAt))).toBe(false);
    });

    it('generates the images it is asked for and filters them by type', async () => {
      const started = await api('POST', '/assets/image', {
        personaId,
        prompt: 'a red door',
        count: 3,
        aspect: '1:1',
      });
      expect(started.status).toBe(202);
      const run = started.body['pipelineRunId'] as string;
      await settle();
      const images = await api('GET', `/assets?pipelineRunId=${run}&type=image`);
      expect(images.body['items']).toHaveLength(3);
      expect((await api('GET', `/assets?pipelineRunId=${run}&type=video`)).body['items']).toEqual(
        [],
      );
      const job = await api('GET', `/render-jobs/${run}`);
      expect(job.body['stages']).toEqual(
        expect.arrayContaining([expect.objectContaining({ stage: 'image', status: 'succeeded' })]),
      );
      // Each job says when it was queued, taken and ended.
      const image = (job.body['stages'] as Array<Record<string, string>>).find(
        (stage) => stage['stage'] === 'image',
      );
      for (const field of ['createdAt', 'startedAt', 'finishedAt']) {
        expect(Number.isNaN(Date.parse(image?.[field] ?? '')), field).toBe(false);
      }
      expect(Date.parse(image!['finishedAt']!)).toBeGreaterThanOrEqual(
        Date.parse(image!['createdAt']!),
      );
    });

    it('needs a persona to list ideas or scripts', async () => {
      expect((await api('GET', '/content-ideas')).status).toBe(400);
      expect((await api('GET', '/content-ideas?personaId=p_missing')).status).toBe(404);
      expect((await api('GET', '/scripts')).status).toBe(400);
      expect((await api('GET', '/scripts?personaId=p_missing')).status).toBe(404);
      expect((await api('GET', `/scripts?personaId=${personaId}`)).status).toBe(200);
    });

    it('answers 404 for an idea, a script or a job about something that does not exist', async () => {
      expect(
        (await api('POST', '/content-ideas', { personaId: 'p_missing', count: 1, themes: [] }))
          .status,
      ).toBe(404);
      expect((await api('POST', '/content-ideas/i_missing/approve')).status).toBe(404);
      expect(
        (await api('POST', '/scripts', { ideaId: 'i_missing', durationTargetSec: 30 })).status,
      ).toBe(404);
      expect((await api('GET', '/scripts/s_missing')).status).toBe(404);
      expect((await api('POST', '/scripts/s_missing/approve')).status).toBe(404);
      expect(
        (
          await api('POST', '/render-jobs', {
            scriptId: 's_missing',
            deliverables: ['short_video'],
          })
        ).status,
      ).toBe(404);
    });

    it.each([
      [{ scriptId: 's_1' }],
      [{ scriptId: 's_1', deliverables: [] }],
      [{ scriptId: 's_1', deliverables: ['a_film'] }],
    ])('refuses the render request %j', async (payload) => {
      expect((await api('POST', '/render-jobs', payload)).status).toBe(400);
    });

    it('answers an unknown run with no stages, not with an error', async () => {
      const res = await api('GET', '/render-jobs/r_missing');
      expect(res).toMatchObject({ status: 200, body: { pipelineRunId: 'r_missing', stages: [] } });
    });
  });

  describe('reviews and publishing', () => {
    let assetId: string;
    let reviewId: string;
    let accountId: string;

    beforeAll(async () => {
      const imported = await api('POST', '/scripts/import', {
        personaHandle: 'mara',
        durationTargetSec: 10,
        ideaTitle: 'T',
        ideaSummary: 'S',
        structure: { hook: 'h', beats: ['b'], cta: 'c', captionStyle: 'none' },
      });
      const scriptId = imported.body['scriptId'] as string;
      await api('POST', `/scripts/${scriptId}/approve`);
      const started = await api('POST', '/render-jobs', {
        scriptId,
        deliverables: ['short_video'],
      });
      const run = started.body['pipelineRunId'] as string;
      for (let i = 0; i < 60; i += 1) {
        await settle();
        const reviews = await api('GET', '/reviews');
        const pending = (
          reviews.body['items'] as Array<{ id: string; assetId: string; stage: string }>
        ).find((r) => r.stage === 'composite');
        if (pending) {
          reviewId = pending.id;
          assetId = pending.assetId;
          break;
        }
      }
      expect(reviewId, `no review for run ${run}`).toBeDefined();
      const account = await api('POST', '/publishing-accounts', {
        personaId,
        platform: 'manual',
        accountHandle: 'mara',
      });
      accountId = account.body['id'] as string;
    });

    const schedule = (overrides: Record<string, unknown> = {}) =>
      api('POST', '/schedules', {
        accountId,
        assetId,
        caption: 'A caption',
        hashtags: ['#x'],
        scheduledFor: '2027-01-15T12:00:00.000Z',
        ...overrides,
      });

    it('does not schedule a video whose review is pending', async () => {
      const res = await schedule();
      expect(res.status).toBe(400);
      expect(res.body['detail']).toContain('unresolved review');
    });

    it('needs a reason to reject, and answers 404 for an unknown review', async () => {
      expect((await api('POST', `/reviews/${reviewId}/reject`, {})).status).toBe(400);
      expect((await api('POST', `/reviews/${reviewId}/reject`, { reason: '' })).status).toBe(400);
      expect((await api('POST', '/reviews/rev_missing/approve', {})).status).toBe(404);
      expect((await api('POST', '/reviews/rev_missing/reject', { reason: 'x' })).status).toBe(404);
    });

    it('approves the review, and then the video can be scheduled', async () => {
      const approved = await api('POST', `/reviews/${reviewId}/approve`, { note: 'Good.' });
      expect(approved.body).toMatchObject({
        status: 'approved',
        assignedTo: 'operator',
        reviewerNote: 'Good.',
      });
      const pending = (await api('GET', '/reviews')).body['items'] as Array<{ id: string }>;
      expect(pending.map((r) => r.id)).not.toContain(reviewId);

      const created = await schedule();
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ status: 'pending', hashtags: ['#x'] });
    });

    it.each([
      [{ scheduledFor: 'tomorrow' }],
      [{ caption: 'x'.repeat(2201) }],
      [{ hashtags: Array.from({ length: 31 }, () => '#x') }],
    ])('refuses the schedule %j', async (overrides) => {
      expect((await schedule(overrides)).status).toBe(400);
    });

    it('answers 404 for a schedule about an account or an asset that does not exist', async () => {
      expect((await schedule({ accountId: 'pa_missing' })).status).toBe(404);
      expect((await schedule({ assetId: 'a_missing' })).status).toBe(404);
      expect((await api('POST', '/posts', { scheduleId: 'sch_missing' })).status).toBe(404);
      expect((await api('GET', '/posts/pp_missing')).status).toBe(404);
      expect((await api('DELETE', '/schedules/sch_missing')).status).toBe(404);
    });

    it('cancels a schedule', async () => {
      const created = await schedule();
      const id = created.body['id'] as string;
      expect((await api('DELETE', `/schedules/${id}`)).status).toBe(204);
      const all = (await api('GET', '/schedules')).body['items'] as Array<{
        id: string;
        status: string;
      }>;
      expect(all.find((s) => s.id === id)?.status).toBe('cancelled');
    });

    it('lists the publishing accounts of a persona, and needs the persona', async () => {
      const mine = await api('GET', `/publishing-accounts?personaId=${personaId}`);
      expect((mine.body['items'] as Array<{ id: string }>).map((a) => a.id)).toEqual([accountId]);
      expect((await api('GET', '/publishing-accounts')).status).toBe(400);
      expect((await api('GET', '/publishing-accounts?personaId=p_missing')).status).toBe(404);
      expect(
        (
          await api('POST', '/publishing-accounts', {
            personaId: 'p_missing',
            platform: 'manual',
            accountHandle: 'x',
          })
        ).status,
      ).toBe(404);
    });
  });

  describe('costs and the administrator', () => {
    it('reports the costs and the caps to an operator', async () => {
      const summary = await api('GET', '/costs/summary');
      expect(summary.body).toMatchObject({ totalUSD: 0 });
      expect(Date.parse(summary.body['fromIso'] as string)).toBeLessThan(Date.now());

      const window = await api(
        'GET',
        '/costs/summary?from=2020-01-01T00:00:00Z&to=2020-12-31T00:00:00Z',
      );
      expect(window.body).toMatchObject({ fromIso: '2020-01-01T00:00:00Z', totalUSD: 0 });

      const budgets = await api('GET', '/budgets');
      expect(budgets.body).toMatchObject({
        caps: { perAssetUSD: 0.5, perPersonaDailyUSD: 25, tenantMonthlyUSD: 1000 },
        utilization: { tenantMonthlyUSD: 0 },
      });
      const records = (await api('GET', '/costs/records')).body['items'] as unknown[];
      expect(records.length).toBeGreaterThan(0);
    });

    it('lets only an administrator see the providers, the audit log and the model calls', async () => {
      for (const path of ['/vendors', '/audit', '/model-calls']) {
        expect((await api('GET', path)).status, path).toBe(403);
        expect((await api('GET', path, undefined, ADMIN)).status, path).toBe(200);
      }
    });

    it('checks a provider for an administrator', async () => {
      const health = await api('POST', '/vendors/llm/mock/test', undefined, ADMIN);
      expect(health.body).toMatchObject({ healthy: true });
      expect((await api('POST', '/vendors/llm/mock/test')).status).toBe(403);
      const unknown = await api('POST', '/vendors/llm/no-such-vendor/test', undefined, ADMIN);
      expect(unknown.status).toBe(404);
    });

    it('records in the audit log who did each thing', async () => {
      const audit = await api('GET', '/audit', undefined, ADMIN);
      const entries = audit.body['items'] as Array<{ action: string; actorId: string }>;
      expect(entries.find((e) => e.action === 'persona.created')?.actorId).toBe('operator');
      expect(entries.find((e) => e.action === 'asset.generated')?.actorId).toBe('system');
    });

    it('pages the model calls of the tenant, the most recent first', async () => {
      const page = await api('GET', '/model-calls?limit=2', undefined, ADMIN);
      const items = page.body['items'] as Array<{ createdAt: string }>;
      expect(items).toHaveLength(2);
      expect(items[0]!.createdAt >= items[1]!.createdAt).toBe(true);
      expect(page.body['nextCursor']).toBe('2');
      expect(
        (await api('GET', '/model-calls?pipelineRunId=r_missing', undefined, ADMIN)).body,
      ).toEqual({
        items: [],
      });
    });

    it('lists the prompts to anyone with a key, and lets only an administrator change them', async () => {
      const templates = await api('GET', '/prompts');
      expect(templates.status).toBe(200);
      const [template] = templates.body as unknown as Array<{ id: string }>;
      expect((await api('GET', `/prompts/${template!.id}/versions`)).status).toBe(200);
      const body = { version: '9.0.0', userTemplate: 'x', variableSchema: {} };
      expect((await api('POST', `/prompts/${template!.id}/versions`, body)).status).toBe(403);
      expect((await api('POST', '/prompts/versions/pv_x/activate')).status).toBe(403);
    });
  });
});
