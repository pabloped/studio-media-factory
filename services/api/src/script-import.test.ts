import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importScriptRequest } from '@aivg/contracts';
import { createLogger, loadConfig } from '@aivg/core';
import { registerAllWorkers } from '@aivg/worker';
import { buildApp } from './app.js';

// Importing a script: what a spec file says about each shot has to reach the
// stored script and the images made from it.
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

const AUTH = `Bearer ${env.API_KEY_OPERATOR}`;

const MOTIONS = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'static'] as const;

/** One shot for each kind of motion, and a last one that sets none. */
const SHOTS = [
  ...MOTIONS.map((motion, order) => ({
    order,
    imagePrompt: `scene ${order}`,
    durationSec: 4,
    motion,
    ...(order > 0 && { transitionIn: 'fade' as const }),
    ...(order === 1 && { dialogText: 'a line for this shot' }),
  })),
  { order: MOTIONS.length, imagePrompt: 'the last scene', durationSec: 4 },
];

function spec(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    personaHandle: 'narrator',
    durationTargetSec: 24,
    ideaTitle: 'A script with camera motion',
    ideaSummary: 'Checks that every option of a shot survives the import.',
    ideaThemes: ['test'],
    structure: {
      hook: 'Watch the camera move.',
      beats: ['It zooms.', 'It pans.'],
      cta: 'That is all.',
      aspect: '16:9',
      useIdentity: false,
      captionStyle: 'none',
      shots: SHOTS,
    },
    ...overrides,
  };
}

describe('importing a script', () => {
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let runtime: Awaited<ReturnType<typeof buildApp>>['runtime'];

  async function post(url: string, payload?: unknown): Promise<{ status: number; body: unknown }> {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1${url}`,
      headers: { authorization: AUTH },
      ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
    });
    return { status: res.statusCode, body: res.json() };
  }

  async function get(url: string): Promise<unknown> {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1${url}`,
      headers: { authorization: AUTH },
    });
    expect(res.statusCode, url).toBe(200);
    return res.json();
  }

  beforeAll(async () => {
    const built = await buildApp({
      config: loadConfig(env),
      logger: createLogger({ service: 'api', level: 'fatal' }),
    });
    app = built.app;
    runtime = built.runtime;
    registerAllWorkers(runtime);
    await runtime.jobBus.start();
    const persona = await post('/personas', { handle: 'narrator', displayName: 'Narrator' });
    expect(persona.status).toBe(201);
  });

  afterAll(async () => {
    await runtime.jobBus.stop();
    await app.close();
  });

  it('keeps the motion, the transition and the line of every shot', async () => {
    const imported = await post('/scripts/import', spec());
    expect(imported.status).toBe(201);
    const { scriptId } = imported.body as { scriptId: string };

    const stored = (await get(`/scripts/${scriptId}`)) as {
      structure: { shots: Array<Record<string, unknown>> };
    };
    expect(stored.structure.shots).toEqual(SHOTS);
    // A shot that sets no motion gets none: the default belongs to the editor.
    expect(stored.structure.shots.at(-1)).not.toHaveProperty('motion');
  });

  it('gives each generated image the motion of its shot', async () => {
    const imported = await post('/scripts/import', spec());
    const { scriptId } = imported.body as { scriptId: string };
    await post(`/scripts/${scriptId}/approve`);
    const started = await post('/render-jobs', { scriptId, deliverables: ['short_video'] });
    expect(started.status).toBe(202);
    const { pipelineRunId } = started.body as { pipelineRunId: string };

    let images: Array<{ metadata: Record<string, unknown> }> = [];
    for (let i = 0; i < 100 && images.length < SHOTS.length; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const page = (await get(`/assets?pipelineRunId=${pipelineRunId}&type=image`)) as {
        items: Array<{ metadata: Record<string, unknown> }>;
      };
      images = page.items;
    }
    expect(images).toHaveLength(SHOTS.length);

    const byShot = new Map(images.map((img) => [img.metadata['shotIndex'], img.metadata]));
    for (const shot of SHOTS) {
      const metadata = byShot.get(shot.order);
      expect(metadata, `shot ${shot.order}`).toBeDefined();
      expect(metadata?.['shotMotion'], `motion of shot ${shot.order}`).toBe(
        'motion' in shot ? shot.motion : undefined,
      );
      // A shot that asks for no transition is joined with a plain cut.
      expect(metadata?.['shotTransitionIn'], `transition of shot ${shot.order}`).toBe(
        'transitionIn' in shot ? shot.transitionIn : 'cut',
      );
    }
  });

  it('refuses a motion it does not know', async () => {
    const structure = spec()['structure'] as Record<string, unknown>;
    const res = await post(
      '/scripts/import',
      spec({
        structure: {
          ...structure,
          shots: [{ order: 0, imagePrompt: 'x', durationSec: 4, motion: 'spin' }],
        },
      }),
    );
    expect(res.status).toBe(400);
  });

  describe('the summary of the idea', () => {
    it.each([
      ['is missing', undefined],
      ['is empty', ''],
    ])('refuses a script when it %s', async (_name, ideaSummary) => {
      const body = spec();
      if (ideaSummary === undefined) delete body['ideaSummary'];
      else body['ideaSummary'] = ideaSummary;
      const res = await post('/scripts/import', body);
      expect(res.status).toBe(400);
    });

    it('is required by the contract, with no default', () => {
      const withoutSummary = spec();
      delete withoutSummary['ideaSummary'];
      const parsed = importScriptRequest.safeParse(withoutSummary);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual(['ideaSummary']);
    });
  });
});

describe('the example specs in scripts/specs', () => {
  const dir = fileURLToPath(new URL('../../../scripts/specs/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

  it('finds the examples', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s is a script the API accepts', (file) => {
    const parsed = importScriptRequest.safeParse(JSON.parse(readFileSync(`${dir}${file}`, 'utf8')));
    expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
  });
});
