import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importScriptRequest } from '@aivg/contracts';
import { shotAnchorProblem } from '@aivg/domain';
import { createLogger, loadConfig } from '@aivg/core';
import type { MockLLMProvider } from '@aivg/providers';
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

  /** Start a script and wait for its edited video. Gives back the job of the run. */
  async function runToEdited(
    overrides: Record<string, unknown>,
  ): Promise<{ imagesDone: number; stages: Array<{ stage: string; status: string }> }> {
    const imported = await post('/scripts/import', spec(overrides));
    expect(imported.status).toBe(201);
    const { scriptId } = imported.body as { scriptId: string };
    await post(`/scripts/${scriptId}/approve`);
    const started = await post('/render-jobs', { scriptId, deliverables: ['short_video'] });
    const { pipelineRunId } = started.body as { pipelineRunId: string };
    for (let i = 0; i < 200; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const job = (await get(`/render-jobs/${pipelineRunId}`)) as {
        imagesDone: number;
        stages: Array<{ stage: string; status: string }>;
      };
      if (job.stages.some((s) => s.stage === 'composite' && s.status === 'succeeded')) return job;
    }
    throw new Error('the edited video never appeared');
  }

  const twoScenes = (useIdentity: boolean) => ({
    structure: {
      hook: 'Two scenes.',
      beats: ['The first.', 'The second.'],
      cta: 'The end.',
      aspect: '16:9',
      useIdentity,
      captionStyle: 'none',
      shots: [
        { order: 0, imagePrompt: 'first', durationSec: 2 },
        { order: 1, imagePrompt: 'second', durationSec: 2 },
      ],
    },
  });

  it('skips the face check in a video made without the face, and still edits it', async () => {
    const job = await runToEdited(twoScenes(false));
    expect(job.stages.filter((s) => s.stage === 'identity')).toHaveLength(0);
    expect(job.stages.filter((s) => s.stage === 'composite')).toHaveLength(1);
    expect(job.imagesDone).toBe(2);
  });

  it('checks the face of every image in a video made with it', async () => {
    const job = await runToEdited(twoScenes(true));
    expect(job.stages.filter((s) => s.stage === 'identity')).toHaveLength(2);
    expect(job.stages.filter((s) => s.stage === 'composite')).toHaveLength(1);
    expect(job.imagesDone).toBe(2);
  });

  /** Run a script to the end and give back the length of the edited video. */
  async function editedVideoMs(overrides: Record<string, unknown>): Promise<number> {
    const imported = await post('/scripts/import', spec(overrides));
    expect(imported.status).toBe(201);
    const { scriptId } = imported.body as { scriptId: string };
    await post(`/scripts/${scriptId}/approve`);
    const started = await post('/render-jobs', { scriptId, deliverables: ['short_video'] });
    const { pipelineRunId } = started.body as { pipelineRunId: string };

    for (let i = 0; i < 200; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const page = (await get(`/assets?pipelineRunId=${pipelineRunId}&type=video`)) as {
        items: Array<{ stage: string; durationMs: number }>;
      };
      const edited = page.items.find((asset) => asset.stage === 'composite');
      if (edited) return edited.durationMs;
    }
    throw new Error('the edited video never appeared');
  }

  /** The placeholder voice reads 2.5 words a second. */
  const narration = (words: number) => ({
    hook: 'One two three four five.',
    beats: [Array.from({ length: words - 10 }, () => 'word').join(' ')],
    cta: 'Six seven eight nine ten.',
    aspect: '16:9',
    useIdentity: false,
    captionStyle: 'none',
  });

  it('lengthens the scenes when the narration is longer, so the voice is not cut', async () => {
    // 100 words are 40 seconds of narration, over 8 seconds of scenes.
    const ms = await editedVideoMs({
      structure: {
        ...narration(100),
        shots: [
          { order: 0, imagePrompt: 'first', durationSec: 2 },
          { order: 1, imagePrompt: 'second', durationSec: 6 },
        ],
      },
    });
    expect(ms).toBe(40_200);
  });

  it('keeps the scenes of a script whose narration ends during the last one', async () => {
    // 50 words are 20 seconds: the last scene starts at 16 and runs to 30.
    const ms = await editedVideoMs({
      structure: {
        ...narration(50),
        shots: [
          { order: 0, imagePrompt: 'first', durationSec: 16 },
          { order: 1, imagePrompt: 'second', durationSec: 14 },
        ],
      },
    });
    expect(ms).toBe(30_000);
  });

  it('shortens the scenes when the last one would never be shown', async () => {
    // 50 words are 20 seconds, and the last scene would start at 40.
    const ms = await editedVideoMs({
      structure: {
        ...narration(50),
        shots: [
          { order: 0, imagePrompt: 'first', durationSec: 40 },
          { order: 1, imagePrompt: 'second', durationSec: 20 },
        ],
      },
    });
    expect(ms).toBe(20_200);
  });

  it('writes a long script from a topic, with the scenes that were asked for', async () => {
    const personas = (await get('/personas')) as { items: Array<{ id: string; handle: string }> };
    const personaId = personas.items.find((p) => p.handle === 'narrator')!.id;
    await post('/content-ideas', { personaId, count: 1, themes: ['the Silk Road'] });

    let ideaId: string | undefined;
    for (let i = 0; i < 100 && !ideaId; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      const ideas = (await get(`/content-ideas?personaId=${personaId}`)) as {
        items: Array<{ id: string; title: string }>;
      };
      // The scripts imported above left ideas of their own on this persona.
      ideaId = ideas.items.find((idea) => idea.title.startsWith('[mock]'))?.id;
    }
    expect(ideaId).toBeDefined();
    await post(`/content-ideas/${ideaId}/approve`);

    // The prompt of a long script needs the number of beats and of words that
    // fit in the length asked for: without them no script is written at all.
    const asked = await post('/scripts', {
      ideaId,
      durationTargetSec: 60,
      variants: 1,
      format: 'long_form',
      shotCount: 4,
    });
    expect(asked.status).toBe(202);

    let scripts: Array<{ structure: { shots?: unknown[]; beats: string[] } }> = [];
    for (let i = 0; i < 100 && scripts.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      scripts = ((await get(`/scripts?ideaId=${ideaId}`)) as { items: typeof scripts }).items;
    }
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.structure.shots).toHaveLength(4);
    expect(scripts[0]!.structure.beats.length).toBeGreaterThan(0);
  });

  /** Ask for a script on a topic and give it back when it is written. */
  async function generatedScript(request: Record<string, unknown>): Promise<{
    id: string;
    structure: { shots?: Array<{ imagePrompt: string }>; useIdentity?: boolean; beats: string[] };
  }> {
    const personas = (await get('/personas')) as { items: Array<{ id: string; handle: string }> };
    const personaId = personas.items.find((p) => p.handle === 'narrator')!.id;
    const before = (
      (await get(`/content-ideas?personaId=${personaId}`)) as { items: Array<{ id: string }> }
    ).items.map((idea) => idea.id);
    await post('/content-ideas', { personaId, count: 1, themes: ['small models'] });

    let ideaId: string | undefined;
    for (let i = 0; i < 100 && !ideaId; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      const ideas = (await get(`/content-ideas?personaId=${personaId}`)) as {
        items: Array<{ id: string }>;
      };
      ideaId = ideas.items.find((idea) => !before.includes(idea.id))?.id;
    }
    expect(ideaId).toBeDefined();
    await post(`/content-ideas/${ideaId}/approve`);

    const asked = await post('/scripts', {
      ideaId,
      durationTargetSec: 30,
      variants: 1,
      ...request,
    });
    expect(asked.status).toBe(202);
    type Stored = Awaited<ReturnType<typeof generatedScript>>;
    let scripts: Stored[] = [];
    for (let i = 0; i < 100 && scripts.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      scripts = ((await get(`/scripts?ideaId=${ideaId}`)) as { items: Stored[] }).items;
    }
    expect(scripts).toHaveLength(1);
    return scripts[0]!;
  }

  /** Make the video of a script and give back the prompt of its image. */
  async function imagePromptOf(scriptId: string): Promise<string> {
    await post(`/scripts/${scriptId}/approve`);
    const started = await post('/render-jobs', { scriptId, deliverables: ['short_video'] });
    const { pipelineRunId } = started.body as { pipelineRunId: string };
    for (let i = 0; i < 100; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const page = (await get(`/assets?pipelineRunId=${pipelineRunId}&type=image`)) as {
        items: Array<{ source: { prompt: string } }>;
      };
      if (page.items.length > 0) return page.items[0]!.source.prompt;
    }
    throw new Error('the image never appeared');
  }

  it('gives a short video a scene for its image, with the persona in it', async () => {
    const script = await generatedScript({});
    // The scene comes from the model: before, the image prompt was the first
    // sentence of the narration, which describes nothing to draw.
    expect(script.structure.shots).toEqual([
      { order: 0, imagePrompt: '[mock] a desk by a window in morning light', durationSec: 30 },
    ]);
    expect(script.structure).not.toHaveProperty('useIdentity');

    const prompt = await imagePromptOf(script.id);
    expect(prompt).toContain('[mock] a desk by a window in morning light');
    expect(prompt).toContain('portrait');
  });

  it('leaves the persona out of the image when the request says so', async () => {
    const script = await generatedScript({ useIdentity: false });
    expect(script.structure.useIdentity).toBe(false);

    const prompt = await imagePromptOf(script.id);
    expect(prompt).toContain('[mock] a desk by a window in morning light');
    // No portrait framing: the image is the scene and nothing else.
    expect(prompt).not.toContain('portrait');
    expect(prompt).not.toContain('looking directly at camera');
  });

  it('leaves the persona out of every image of a long video as well', async () => {
    const script = await generatedScript({ format: 'long_form', shotCount: 4, useIdentity: false });
    expect(script.structure.useIdentity).toBe(false);
    expect(script.structure.shots).toHaveLength(4);
  });

  describe('with a model that leaves the scene out and writes too much', () => {
    // What the local model of 3B parameters did: no scene for the image, and
    // four beats of 16 words where four of 11 were asked for.
    const long = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
    const llm = () => runtime.registry.get<MockLLMProvider>('llm', 'mock');

    beforeAll(() => {
      llm().setStructuredAnswer(
        'ScriptStructure',
        JSON.stringify({
          hook: long(12),
          beats: [long(15), long(15), long(19), long(17)],
          cta: long(14),
        }),
      );
    });
    afterAll(() => llm().setStructuredAnswer('ScriptStructure', undefined));

    it('asks the model for the scene alone, and the image is that scene', async () => {
      const script = await generatedScript({ useIdentity: false });
      const scene = script.structure.shots?.[0]?.imagePrompt ?? '';
      // The placeholder model answers a text request with the start of the
      // prompt it was given, which is the prompt for the scene.
      expect(scene).toContain('[mock-llm] The narration:');
      // The idea is the last resort, for when the second request fails too.
      expect(scene).not.toContain('nobody in the frame');

      const prompt = await imagePromptOf(script.id);
      expect(prompt).toContain('[mock-llm] The narration:');
      expect(prompt).not.toContain('portrait');
    });

    it('asks for the scene as well when the persona is in the image', async () => {
      const script = await generatedScript({});
      expect(script.structure.shots?.[0]?.imagePrompt).toContain('[mock-llm] The narration:');
      expect(await imagePromptOf(script.id)).toContain('portrait');
    });

    it('drops the beats that do not fit in the length asked for', async () => {
      const script = await generatedScript({});
      // 92 words for a budget of 70: the last beat goes, and 75 words stay.
      expect(script.structure.beats).toHaveLength(3);
      expect(script.structure.beats.at(-1)).toBe(long(19));
    });

    it('keeps every beat when the video is long enough for them', async () => {
      const script = await generatedScript({ durationTargetSec: 45 });
      expect(script.structure.beats).toHaveLength(4);
    });
  });

  it('refuses a value of useIdentity that is not true or false', async () => {
    const refused = await post('/scripts', {
      ideaId: 'i_any',
      durationTargetSec: 30,
      useIdentity: 'off',
    });
    expect(refused.status).toBe(400);
  });

  describe('a caption style that needs the Whisper service', () => {
    // The styles that show the words one by one take their timing from
    // Whisper. This app runs without it, like one set up from the README
    // before the optional features.
    const captions = (captionStyle: string): Record<string, unknown> => {
      const base = spec() as { structure: Record<string, unknown> };
      return { ...base, structure: { ...base.structure, captionStyle } };
    };

    it.each(['tiktok-yellow', 'tiktok-cyan', 'tiktok-green'])(
      'refuses %s when a script is saved, and says what works',
      async (style) => {
        const refused = await post('/scripts/import', captions(style));
        expect(refused.status).toBe(400);
        const detail = (refused.body as { detail: string }).detail;
        expect(detail).toContain(`"${style}"`);
        expect(detail).toContain('Whisper');
        expect(detail).toContain('Use "classic"');
        expect(detail).toContain('LOCAL_WHISPER_PROVIDER_ENABLED');
      },
    );

    it.each(['classic', 'none'])('accepts %s, which needs no service', async (style) => {
      expect((await post('/scripts/import', captions(style))).status).toBe(201);
    });

    it('refuses to start the video of a stored script with such a style', async () => {
      // A script stored while Whisper was on, and made after it was turned off.
      const imported = await post('/scripts/import', captions('classic'));
      const { scriptId } = imported.body as { scriptId: string };
      const stored = (await runtime.persistence.scripts.findById(scriptId))!;
      await runtime.persistence.scripts.update({
        ...stored,
        structure: { ...stored.structure, captionStyle: 'tiktok-yellow' },
      });
      await post(`/scripts/${scriptId}/approve`);

      const refused = await post('/render-jobs', { scriptId, deliverables: ['short_video'] });
      expect(refused.status).toBe(400);
      expect((refused.body as { detail: string }).detail).toContain('Use "classic"');
      // Nothing was started: no image and no voice were generated for it.
      const jobs = await runtime.persistence.renderJobs.listByPipelineRun(
        (refused.body as { pipelineRunId?: string }).pipelineRunId ?? 'none',
      );
      expect(jobs).toEqual([]);
    });
  });

  describe('shots that say where in the narration they start', () => {
    // 100 words are 40 seconds: the hook ends at 2, the closing line starts at 38.
    const anchored = (anchors: Array<string | undefined>): Record<string, unknown> => ({
      structure: {
        ...narration(100),
        shots: anchors.map((startsAt, order) => ({
          order,
          imagePrompt: `scene ${order}`,
          // Written for a slower reading: 50 seconds in all.
          durationSec: order === 2 ? 30 : 10,
          ...(startsAt !== undefined && { startsAt }),
        })),
      },
    });

    it('are placed by the narration, not by the seconds written on them', async () => {
      // Without "startsAt" the narration ends during the last shot, so the
      // written durations are kept and the video is cut at their end.
      expect(await editedVideoMs(anchored([undefined, undefined, undefined]))).toBe(50_000);
      // With it, the scenes run to the end of the narration and a moment more.
      expect(await editedVideoMs(anchored(['hook', 'beat:1', 'cta']))).toBe(40_200);
    });

    it('keep the field when the script is stored', async () => {
      const imported = await post('/scripts/import', spec(anchored(['hook', 'beat:1', 'cta'])));
      expect(imported.status).toBe(201);
      const { scriptId } = imported.body as { scriptId: string };
      const stored = (await get(`/scripts/${scriptId}`)) as {
        structure: { shots: Array<{ startsAt?: string }> };
      };
      expect(stored.structure.shots.map((shot) => shot.startsAt)).toEqual([
        'hook',
        'beat:1',
        'cta',
      ]);
    });

    it.each([
      [['hook', undefined, 'cta'], '2 of 3 shots have it'],
      [['beat:1', 'cta', undefined], '2 of 3 shots have it'],
      [['beat:1', 'cta'], 'The first shot must start at "hook"'],
      [['hook', 'beat:5', 'cta'], 'the script has 1 beats'],
      [['hook', 'cta', 'beat:1'], 'which is not after "cta"'],
    ])('are refused when they do not follow the narration: %j', async (anchors, message) => {
      const refused = await post('/scripts/import', spec(anchored(anchors)));
      expect(refused.status).toBe(400);
      expect((refused.body as { detail: string }).detail).toContain(message);
    });

    it('are refused when the text is not the name of a part', async () => {
      const refused = await post('/scripts/import', spec(anchored(['hook', 'the middle', 'cta'])));
      expect(refused.status).toBe(400);
      expect(JSON.stringify(refused.body)).toContain('startsAt');
    });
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

describe('importing a script, with the Whisper service enabled', () => {
  let app: Awaited<ReturnType<typeof buildApp>>['app'];

  beforeAll(async () => {
    const built = await buildApp({
      config: loadConfig({
        ...env,
        LOCAL_WHISPER_PROVIDER_ENABLED: 'true',
        WHISPER_BASE_URL: 'http://localhost:8022',
      }),
      logger: createLogger({ service: 'api', level: 'fatal' }),
    });
    app = built.app;
    await app.inject({
      method: 'POST',
      url: '/api/v1/personas',
      headers: { authorization: AUTH },
      payload: { handle: 'narrator', displayName: 'Narrator' },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts a caption style that shows the words one by one', async () => {
    const base = spec() as { structure: Record<string, unknown> };
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/scripts/import',
      headers: { authorization: AUTH },
      payload: { ...base, structure: { ...base.structure, captionStyle: 'tiktok-yellow' } },
    });
    expect(res.statusCode, res.body).toBe(201);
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
    // Shots that say where in the narration they start do so in order.
    if (parsed.success) expect(shotAnchorProblem(parsed.data.structure)).toBeUndefined();
  });
});
