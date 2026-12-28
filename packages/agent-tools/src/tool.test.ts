import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiClient, ApiError } from './api-client.js';
import { defineTool, levelAllows, TOOL_LEVELS } from './tool.js';
import { createTools, DEFAULT_MAX_WAIT_SEC } from './tools.js';

describe('levelAllows', () => {
  it('lets each level use its own tools and the ones below', () => {
    expect(levelAllows('create', 'create')).toBe(true);
    expect(levelAllows('review', 'create')).toBe(true);
    expect(levelAllows('publish', 'review')).toBe(true);
    expect(levelAllows('publish', 'publish')).toBe(true);
  });

  it('never lets a level use a tool above it', () => {
    expect(levelAllows('create', 'review')).toBe(false);
    expect(levelAllows('create', 'publish')).toBe(false);
    expect(levelAllows('review', 'publish')).toBe(false);
  });

  it('orders the levels from the least to the most autonomy', () => {
    expect([...TOOL_LEVELS]).toEqual(['create', 'review', 'publish']);
  });
});

describe('defineTool', () => {
  const echo = defineTool({
    name: 'echo',
    title: 'Echo',
    description: 'Returns its input.',
    level: 'create',
    readOnly: true,
    input: {
      text: z.string().min(1).describe('What to return.'),
      times: z.number().int().min(1).max(3).default(1),
    },
    run: async ({ text, times }) => ({ said: text.repeat(times) }),
  });

  it('runs with a valid input and applies the defaults', async () => {
    expect(await echo.execute({ text: 'a' })).toEqual({ ok: true, data: { said: 'a' } });
    expect(await echo.execute({ text: 'a', times: 3 })).toEqual({
      ok: true,
      data: { said: 'aaa' },
    });
  });

  it.each([
    [{}, 'text'],
    [{ text: '' }, 'text'],
    [{ text: 'a', times: 9 }, 'times'],
    [{ text: 5 }, 'text'],
    [null, 'text'],
    ['not an object', 'echo'],
  ])('refuses %j and names the field', async (input, field) => {
    const outcome = await echo.execute(input);
    expect(outcome.ok).toBe(false);
    expect(outcome).toMatchObject({ error: expect.stringContaining(`Invalid input for echo`) });
    expect((outcome as { error: string }).error).toContain(field);
  });

  it('describes its input as a JSON Schema a model API accepts', () => {
    const schema = echo.inputJsonSchema();
    expect(schema).toMatchObject({
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'What to return.' },
        times: { type: 'integer', minimum: 1, maximum: 3, default: 1 },
      },
    });
    expect(schema).not.toHaveProperty('$schema');
  });

  it('turns a failed request into a message, and never throws', async () => {
    const failing = defineTool({
      name: 'failing',
      title: 'Failing',
      description: 'Always fails.',
      level: 'create',
      readOnly: true,
      input: { how: z.enum(['api', 'bug']) },
      run: async ({ how }) => {
        if (how === 'api') throw new ApiError('not_found', 'Persona not found: x');
        throw new TypeError('boom');
      },
    });
    expect(await failing.execute({ how: 'api' })).toEqual({
      ok: false,
      error: 'Persona not found: x',
    });
    expect(await failing.execute({ how: 'bug' })).toEqual({
      ok: false,
      error: 'The tool failed: boom',
    });
  });
});

describe('createTools', () => {
  // Building the list sends nothing: this address is never called.
  const api = new ApiClient({ apiUrl: 'http://127.0.0.1:1', apiKey: 'k' });
  const names = (options?: Parameters<typeof createTools>[1]): string[] =>
    createTools(api, options).map((tool) => tool.name);

  it('offers by default only the tools of the create level', () => {
    const tools = createTools(api);
    expect(tools.every((tool) => tool.level === 'create')).toBe(true);
    expect(tools.map((tool) => tool.name)).not.toContain('decide_review');
    expect(tools.map((tool) => tool.name)).not.toContain('publish_video');
  });

  it('adds the review tools, then the publish tool', () => {
    const create = names();
    expect(names({ level: 'review' })).toEqual([...create, 'list_reviews', 'decide_review']);
    expect(names({ level: 'publish' })).toEqual([
      ...create,
      'list_reviews',
      'decide_review',
      'publish_video',
    ]);
  });

  it('offers the voice tool only with a samples folder', () => {
    expect(names()).not.toContain('set_persona_voice');
    expect(names({ voiceSamplesDir: '/data/voices' })).toContain('set_persona_voice');
  });

  it('gives every tool a unique name, a description and an object schema', () => {
    const tools = createTools(api, { level: 'publish', voiceSamplesDir: '/data/voices' });
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
    for (const tool of tools) {
      expect(tool.name, tool.name).toMatch(/^[a-z_]+$/);
      expect(tool.description.length, tool.name).toBeGreaterThan(40);
      expect(tool.inputJsonSchema(), tool.name).toMatchObject({ type: 'object' });
    }
  });

  it('marks as read-only only the tools that start and change nothing', () => {
    const tools = createTools(api, { level: 'publish', voiceSamplesDir: '/data/voices' });
    expect(tools.filter((t) => t.readOnly).map((t) => t.name)).toEqual([
      'list_personas',
      'get_persona',
      'get_job',
      'wait_for_job',
      'list_assets',
      'get_asset',
      'list_reviews',
    ]);
  });

  it('limits one wait to what the caller allows', async () => {
    const wait = (maxWaitSec?: number): ReturnType<typeof createTools>[number] =>
      createTools(api, maxWaitSec === undefined ? {} : { maxWaitSec }).find(
        (tool) => tool.name === 'wait_for_job',
      )!;

    expect(wait().description).toContain(`${DEFAULT_MAX_WAIT_SEC} seconds`);
    const tooLong = await wait().execute({
      pipelineRunId: 'r_x',
      timeoutSec: DEFAULT_MAX_WAIT_SEC + 1,
    });
    expect(tooLong.ok).toBe(false);

    expect(wait(900).description).toContain('900 seconds');
    expect(wait(900).inputJsonSchema()).toMatchObject({
      properties: { timeoutSec: { maximum: 900 } },
    });
  });
});
