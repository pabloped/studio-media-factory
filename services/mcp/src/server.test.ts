import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, loadConfig } from '@aivg/core';
import { registerAllWorkers } from '@aivg/worker';
import { buildApp } from '../../api/src/app.js';
import { ApiClient } from '@aivg/agent-tools';
import { createServer, INSTRUCTIONS, SERVER_NAME } from './server.js';

// The real app, with simulated providers and nothing stored on disk. The
// tools reach it over HTTP, as they do in use, and a real MCP client calls
// the tools.
const OPERATOR_KEY = 'test-operator-key-0000000000000000000001';
const ADMIN_KEY = 'test-admin-key-00000000000000000000000002';

const env = {
  NODE_ENV: 'test',
  SERVICE_NAME: 'all',
  BASE_URL: 'http://localhost:3000',
  API_KEY_OPERATOR: OPERATOR_KEY,
  API_KEY_ADMIN: ADMIN_KEY,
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

/** What a client is offered when nothing else is configured. */
const DEFAULT_TOOLS = [
  'list_personas',
  'get_persona',
  'generate_image',
  'import_script',
  'start_video',
  'get_job',
  'wait_for_job',
  'list_assets',
  'get_asset',
];

interface ToolReply {
  isError: boolean;
  text: string;
  /** The parsed result. Only for a call that worked. */
  data: Record<string, unknown>;
}

/** A script of two scenes with the captions off, so the editing ends the run. */
function scriptFor(personaHandle: string): Record<string, unknown> {
  return {
    personaHandle,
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
        {
          order: 1,
          imagePrompt: 'walking shoes on a wooden floor',
          durationSec: 6,
          transitionIn: 'fade',
        },
      ],
    },
  };
}

describe('MCP server against the app', () => {
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let runtime: Awaited<ReturnType<typeof buildApp>>['runtime'];
  let apiUrl: string;
  let client: Client;
  const closers: Array<() => Promise<void>> = [];

  /** Connect a real client to a server that uses the given address and key. */
  async function connect(url: string, apiKey: string): Promise<Client> {
    const server = createServer(new ApiClient({ apiUrl: url, apiKey, timeoutMs: 5_000 }), {
      pollIntervalMs: 25,
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const connected = new Client({ name: 'test-client', version: '0.0.0' });
    await connected.connect(clientSide);
    closers.push(async () => {
      await connected.close();
      await server.close();
    });
    return connected;
  }

  async function call(
    name: string,
    args: Record<string, unknown> = {},
    on: Client = client,
  ): Promise<ToolReply> {
    const result = await on.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text?: string }>;
    const text = content.map((c) => c.text ?? '').join('\n');
    const isError = result.isError === true;
    return { isError, text, data: isError ? {} : (JSON.parse(text) as Record<string, unknown>) };
  }

  /** Call the app directly, to prepare what the tools cannot create. */
  async function api(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const res = await fetch(`${apiUrl}/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${OPERATOR_KEY}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    expect(res.ok, `${method} ${path} → ${res.status}`).toBe(true);
    return res.json();
  }

  async function waitUntilDone(pipelineRunId: string): Promise<ToolReply> {
    for (let i = 0; i < 40; i += 1) {
      const reply = await call('wait_for_job', { pipelineRunId, timeoutSec: 2 });
      if (reply.isError || reply.data['state'] !== 'running') return reply;
    }
    throw new Error(`run ${pipelineRunId} did not end`);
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
    await app.listen({ port: 0, host: '127.0.0.1' });
    apiUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

    // "mara" can narrate. "sketch" has no voice.
    const mara = (await api('POST', '/personas', {
      handle: 'mara',
      displayName: 'Mara',
      niche: ['travel'],
    })) as { id: string };
    await api('POST', `/personas/${mara.id}/voice-profile-from-path`, {
      path: '/tmp/voice.wav',
      language: 'en',
    });
    await api('POST', '/personas', { handle: 'sketch', displayName: 'Sketch' });

    client = await connect(apiUrl, OPERATOR_KEY);
  });

  afterAll(async () => {
    for (const close of closers) await close();
    await runtime.jobBus.stop();
    await app.close();
  });

  describe('what a client sees when it connects', () => {
    it('gets the name of the server and the instructions for the model', () => {
      expect(client.getServerVersion()?.name).toBe(SERVER_NAME);
      expect(client.getInstructions()).toBe(INSTRUCTIONS);
    });

    it('lists exactly the nine tools, each with a description and an input schema', async () => {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(DEFAULT_TOOLS);
      for (const tool of tools) {
        expect(tool.description?.length, tool.name).toBeGreaterThan(40);
        expect(tool.inputSchema.type, tool.name).toBe('object');
        expect(tool.annotations, tool.name).toBeDefined();
      }
    });

    it('offers no tool to publish, review, administer or delete', async () => {
      const { tools } = await client.listTools();
      for (const tool of tools) {
        expect(tool.name).not.toMatch(
          /publish|post|review|reject|schedule|audit|vendor|prompt|delete|remove|persona_create|create_persona/,
        );
        expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
      }
    });

    it('marks as read-only exactly the tools that start nothing', async () => {
      const { tools } = await client.listTools();
      const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name);
      expect(readOnly).toEqual([
        'list_personas',
        'get_persona',
        'get_job',
        'wait_for_job',
        'list_assets',
        'get_asset',
      ]);
    });

    it('describes the script input with the limits of the API', async () => {
      const { tools } = await client.listTools();
      const schema = JSON.stringify(tools.find((t) => t.name === 'import_script')?.inputSchema);
      for (const word of [
        'hook',
        'beats',
        'cta',
        'shots',
        'imagePrompt',
        'durationSec',
        'zoom-in',
      ]) {
        expect(schema, word).toContain(word);
      }
    });
  });

  describe('personas', () => {
    it('lists the personas by handle, without internal ids', async () => {
      const reply = await call('list_personas');
      expect(reply.isError).toBe(false);
      const personas = reply.data['personas'] as Array<Record<string, unknown>>;
      expect(personas.map((p) => p['handle']).sort()).toEqual(['mara', 'sketch']);
      expect(personas.find((p) => p['handle'] === 'mara')).toMatchObject({
        displayName: 'Mara',
        niche: ['travel'],
      });
    });

    it('says a persona with a voice can narrate', async () => {
      const reply = await call('get_persona', { handle: 'mara' });
      expect(reply.data).toMatchObject({
        handle: 'mara',
        voice: { ready: true, language: 'en' },
        face: { ready: false, referencePhotos: 0 },
        canNarrateVideos: true,
      });
    });

    it('says a persona without a voice cannot', async () => {
      const reply = await call('get_persona', { handle: 'sketch' });
      expect(reply.data).toMatchObject({ voice: { ready: false }, canNarrateVideos: false });
    });

    it('names the handles that exist when the handle is wrong', async () => {
      const reply = await call('get_persona', { handle: 'nobody' });
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain('"nobody"');
      expect(reply.text).toContain('mara');
      expect(reply.text).toContain('sketch');
    });
  });

  describe('images', () => {
    it('generates images, waits for them and returns the files', async () => {
      const started = await call('generate_image', {
        personaHandle: 'mara',
        prompt: 'a lighthouse at dusk, photorealistic',
        negativePrompt: 'text, watermark',
        aspect: '16:9',
        count: 2,
        seed: 7,
      });
      expect(started.isError, started.text).toBe(false);
      const pipelineRunId = started.data['pipelineRunId'] as string;
      expect(pipelineRunId).toMatch(/^r_/);

      const done = await waitUntilDone(pipelineRunId);
      expect(done.data, done.text).toMatchObject({ kind: 'image', state: 'succeeded' });

      const listed = await call('list_assets', { pipelineRunId, type: 'image' });
      const assets = listed.data['assets'] as Array<Record<string, unknown>>;
      expect(assets).toHaveLength(2);
      for (const asset of assets) {
        expect(asset).toMatchObject({ type: 'image', status: 'validated' });
      }

      const one = await call('get_asset', { assetId: assets[0]!['id'] });
      expect(one.isError, one.text).toBe(false);
      expect(one.data).toMatchObject({ id: assets[0]!['id'], type: 'image' });

      // The same run, seen without waiting.
      const now = await call('get_job', { pipelineRunId });
      expect(now.data).toMatchObject({ pipelineRunId, state: 'succeeded' });
    });

    it('applies the defaults of the API when only a prompt is given', async () => {
      const started = await call('generate_image', { personaHandle: 'mara', prompt: 'a red door' });
      const done = await waitUntilDone(started.data['pipelineRunId'] as string);
      expect(done.data['state']).toBe('succeeded');
      const listed = await call('list_assets', {
        pipelineRunId: started.data['pipelineRunId'],
      });
      expect(listed.data['assets']).toHaveLength(1);
    });

    it('refuses an input the API would refuse, before calling it', async () => {
      for (const bad of [
        { personaHandle: 'mara', prompt: '' },
        { personaHandle: 'mara', prompt: 'x', count: 9 },
        { personaHandle: 'mara', prompt: 'x', aspect: '3:1' },
        { prompt: 'x' },
      ]) {
        const reply = await call('generate_image', bad);
        expect(reply.isError, JSON.stringify(bad)).toBe(true);
      }
    });

    it('says which handles exist when the persona is unknown', async () => {
      const reply = await call('generate_image', { personaHandle: 'nobody', prompt: 'x' });
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain('mara');
    });
  });

  describe('videos', () => {
    it('saves a script, produces the video and returns the file', async () => {
      const imported = await call('import_script', scriptFor('mara'));
      expect(imported.isError, imported.text).toBe(false);
      expect(imported.data).toMatchObject({ shots: 2 });
      const scriptId = imported.data['scriptId'] as string;

      // Saving a script starts nothing and leaves it as a draft, with the
      // camera motion of each scene as it was written.
      expect(await api('GET', `/scripts/${scriptId}`)).toMatchObject({
        status: 'draft',
        structure: { shots: [{ motion: 'zoom-in' }, { transitionIn: 'fade' }] },
      });

      const started = await call('start_video', { scriptId });
      expect(started.isError, started.text).toBe(false);
      const pipelineRunId = started.data['pipelineRunId'] as string;
      expect(await api('GET', `/scripts/${scriptId}`)).toMatchObject({ status: 'approved' });

      const done = await waitUntilDone(pipelineRunId);
      expect(done.data, done.text).toMatchObject({ kind: 'video', state: 'succeeded' });

      const videos = await call('list_assets', { pipelineRunId, type: 'video' });
      const video = (videos.data['assets'] as Array<Record<string, unknown>>).find(
        (a) => a['stage'] === 'composite',
      );
      expect(video, videos.text).toBeDefined();

      const all = await call('list_assets', { pipelineRunId });
      const types = (all.data['assets'] as Array<Record<string, unknown>>).map((a) => a['type']);
      expect(types.filter((t) => t === 'image')).toHaveLength(2);
      expect(types).toContain('audio');
    });

    it('leaves the finished video waiting for a person to review it', async () => {
      const reviews = (await api('GET', '/reviews')) as { items: Array<{ stage: string }> };
      expect(reviews.items.some((r) => r.stage === 'composite')).toBe(true);
    });

    it('does not start a video for a persona without a voice', async () => {
      const imported = await call('import_script', scriptFor('sketch'));
      const reply = await call('start_video', { scriptId: imported.data['scriptId'] });
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain('no cloned voice');
      // The script was not approved either.
      expect(await api('GET', `/scripts/${imported.data['scriptId'] as string}`)).toMatchObject({
        status: 'draft',
      });
    });

    it('refuses a script the API would refuse, before calling it', async () => {
      const base = scriptFor('mara');
      const structure = base['structure'] as Record<string, unknown>;
      for (const bad of [
        { ...base, durationTargetSec: 2 },
        { ...base, structure: { ...structure, aspect: '4:3' } },
        {
          ...base,
          structure: { ...structure, shots: [{ order: 0, imagePrompt: '', durationSec: 5 }] },
        },
        { ...base, structure: { ...structure, unknownOption: true } },
      ]) {
        const reply = await call('import_script', bad);
        expect(reply.isError, JSON.stringify(bad).slice(0, 120)).toBe(true);
      }
    });

    it('passes on the reason when the app refuses a script', async () => {
      const reply = await call('import_script', scriptFor('nobody'));
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain('Persona not found: nobody');
    });

    it('says the script does not exist', async () => {
      const reply = await call('start_video', { scriptId: 's_missing' });
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain('Script not found');
    });
  });

  describe('jobs and files that do not exist', () => {
    it('answers at once that the id is unknown, without waiting', async () => {
      const startedAt = Date.now();
      const reply = await call('wait_for_job', { pipelineRunId: 'r_missing', timeoutSec: 20 });
      expect(reply.data['state']).toBe('unknown');
      expect(Date.now() - startedAt).toBeLessThan(5_000);
    });

    it('returns an empty list for a run with no files', async () => {
      const reply = await call('list_assets', { pipelineRunId: 'r_missing' });
      expect(reply.data['assets']).toEqual([]);
    });

    it('says the asset does not exist', async () => {
      const reply = await call('get_asset', { assetId: 'a_missing' });
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain('Asset not found');
    });

    it('limits how long one wait may last', async () => {
      const reply = await call('wait_for_job', { pipelineRunId: 'r_missing', timeoutSec: 600 });
      expect(reply.isError).toBe(true);
    });
  });

  describe('when something is wrong around the server', () => {
    it('says the key was refused, and how to fix it, without repeating the key', async () => {
      const wrongKey = 'wrong-key-000000000000000000000000000000';
      const other = await connect(apiUrl, wrongKey);
      for (const [name, args] of [
        ['list_personas', {}],
        ['generate_image', { personaHandle: 'mara', prompt: 'x' }],
        ['get_job', { pipelineRunId: 'r_x' }],
      ] as const) {
        const reply = await call(name, args, other);
        expect(reply.isError, name).toBe(true);
        expect(reply.text, name).toContain('refused the API key');
        expect(reply.text, name).toContain('restart');
        expect(reply.text, name).not.toContain(wrongKey);
      }
    });

    it('says the app is not running, and how to start it', async () => {
      const port = await closedPort();
      const other = await connect(`http://127.0.0.1:${port}`, OPERATOR_KEY);
      const reply = await call('list_personas', {}, other);
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain(`The app is not running at http://127.0.0.1:${port}`);
      expect(reply.text).toContain('npm run dev:all');
      expect(reply.text).not.toContain(OPERATOR_KEY);
    });

    it('cannot reach what only an administrator may do, even if a tool tried', async () => {
      // The server holds the operator key, so the app is the one that refuses.
      const direct = new ApiClient({ apiUrl, apiKey: OPERATOR_KEY });
      await expect(direct.get('/audit')).rejects.toMatchObject({ kind: 'forbidden', status: 403 });
      await expect(direct.get('/vendors')).rejects.toMatchObject({ kind: 'forbidden' });
    });

    it('never puts the key in a tool result', async () => {
      const replies = await Promise.all([
        call('list_personas'),
        call('get_persona', { handle: 'mara' }),
        call('get_persona', { handle: 'nobody' }),
        call('get_job', { pipelineRunId: 'r_missing' }),
        call('get_asset', { assetId: 'a_missing' }),
      ]);
      for (const reply of replies) {
        expect(reply.text).not.toContain(OPERATOR_KEY);
        expect(reply.text).not.toContain(ADMIN_KEY);
      }
    });
  });
});

/** A port on this machine that nothing listens on: opened, read, closed. */
async function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createTcpServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
