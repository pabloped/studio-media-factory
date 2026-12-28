import { NotFoundError, ValidationError } from '@aivg/core';
import type {
  PromptTemplate,
  PromptTemplateRepository,
  PromptVersion,
  PromptVersionRepository,
} from '@aivg/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { PromptRegistry } from './registry.js';
import { hashTemplateBody, renderPrompt } from './renderer.js';
import { seedDefaultPrompts } from './seed.js';

/** The two stores, kept in arrays. The real ones are tested in persistence. */
function stores(): { templates: PromptTemplateRepository; versions: PromptVersionRepository } {
  const templateRows: PromptTemplate[] = [];
  const versionRows: PromptVersion[] = [];
  return {
    templates: {
      create: async (t) => (templateRows.push(t), t),
      findById: async (id) => templateRows.find((t) => t.id === id) ?? null,
      findByName: async (tenantId, name) =>
        templateRows.find(
          (t) => t.name === name && (t.tenantId === tenantId || t.tenantId === null),
        ) ?? null,
      list: async (tenantId) =>
        templateRows.filter((t) => t.tenantId === tenantId || t.tenantId === null),
    },
    versions: {
      create: async (v) => (versionRows.push(v), v),
      findById: async (id) => versionRows.find((v) => v.id === id) ?? null,
      listByTemplate: async (templateId) => versionRows.filter((v) => v.templateId === templateId),
      findActive: async (templateId) =>
        versionRows.find((v) => v.templateId === templateId && v.status === 'active') ?? null,
      update: async (v) => {
        const index = versionRows.findIndex((row) => row.id === v.id);
        versionRows[index] = v;
        return v;
      },
    },
  };
}

function version(overrides: Partial<PromptVersion> = {}): PromptVersion {
  return {
    id: 'pv_1',
    templateId: 'pt_1',
    version: '1.0.0',
    status: 'active',
    systemPrompt: 'You write scripts.',
    userTemplate: 'Write {{count}} lines about {{topic}} for {{persona.name}}.',
    variableSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string' },
        count: { type: 'number' },
        persona: { type: 'object' },
        tags: { type: 'array' },
      },
      required: ['topic', 'count'],
      additionalProperties: false,
    },
    testCases: [],
    hash: 'h',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('renderPrompt', () => {
  it('puts the variables in the template, nested ones too', () => {
    const result = renderPrompt(version(), {
      topic: 'walking',
      count: 3,
      persona: { name: 'Mara' },
    });
    expect(result.rendered).toBe('Write 3 lines about walking for Mara.');
    expect(result).toMatchObject({
      systemPrompt: 'You write scripts.',
      templateId: 'pt_1',
      templateVersion: '1.0.0',
    });
  });

  it('writes a list or an object as JSON, and nothing for a missing value', () => {
    const v = version({
      userTemplate: 'Tags: {{tags}}. Who: {{persona}}. Mood: {{persona.mood}}.',
    });
    const result = renderPrompt(v, {
      topic: 't',
      count: 1,
      tags: ['a', 'b'],
      persona: { name: 'M' },
    });
    expect(result.rendered).toBe('Tags: ["a","b"]. Who: {"name":"M"}. Mood: .');
  });

  it('gives the same hash for the same result, and another for another', () => {
    const a = renderPrompt(version(), { topic: 'walking', count: 3 });
    const b = renderPrompt(version(), { topic: 'walking', count: 3 });
    const c = renderPrompt(version(), { topic: 'running', count: 3 });
    expect(a.hash).toBe(b.hash);
    expect(a.hash).not.toBe(c.hash);
  });

  it.each([
    ['a required variable is missing', { topic: 'walking' }],
    ['a variable has the wrong type', { topic: 'walking', count: 'three' }],
    ['a variable is not in the schema', { topic: 'walking', count: 3, extra: true }],
    ['a list is given where text is expected', { topic: ['walking'], count: 3 }],
  ])('refuses to render when %s', (_name, variables) => {
    expect(() => renderPrompt(version(), variables)).toThrow(ValidationError);
  });

  it('accepts extra variables when the schema allows them', () => {
    const open = version({ variableSchema: { properties: {}, required: [] } });
    expect(() => renderPrompt(open, { anything: 1 })).not.toThrow();
  });

  it('leaves the system prompt out when the version has none', () => {
    const bare = version();
    delete bare.systemPrompt;
    expect(renderPrompt(bare, { topic: 't', count: 1 })).not.toHaveProperty('systemPrompt');
  });

  it('does not change what it was given', () => {
    const v = version();
    const variables = { topic: 'walking', count: 3 };
    const before = JSON.stringify([v, variables]);
    renderPrompt(v, variables);
    expect(JSON.stringify([v, variables])).toBe(before);
  });
});

describe('hashTemplateBody', () => {
  it('changes when the system prompt or the template changes', () => {
    const base = hashTemplateBody('system', 'template');
    expect(hashTemplateBody('system', 'template')).toBe(base);
    expect(hashTemplateBody('system!', 'template')).not.toBe(base);
    expect(hashTemplateBody('system', 'template!')).not.toBe(base);
    expect(hashTemplateBody(undefined, 'template')).not.toBe(base);
  });
});

describe('seedDefaultPrompts', () => {
  it('creates every built-in prompt as version 1.0.0, active', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const all = await templates.list(null);
    expect(all.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'ideas.generate',
        'scripts.generate',
        'images.elaborate',
        'agent.run',
      ]),
    );
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length);
    for (const template of all) {
      expect(await versions.listByTemplate(template.id), template.name).toEqual([
        expect.objectContaining({ version: '1.0.0', status: 'active' }),
      ]);
    }
  });

  it('creates nothing when it runs again', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const before = (await templates.list(null)).length;
    await seedDefaultPrompts(templates, versions);
    await seedDefaultPrompts(templates, versions);
    const after = await templates.list(null);
    expect(after).toHaveLength(before);
    for (const template of after) {
      expect(await versions.listByTemplate(template.id)).toHaveLength(1);
    }
  });

  it('publishes the next version when a built-in prompt has changed', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const template = (await templates.findByName(null, 'scripts.generate'))!;
    const stored = (await versions.findActive(template.id))!;
    // As if the stored version came from an older release of the code.
    await versions.update({ ...stored, hash: 'the-hash-of-an-older-text' });

    await seedDefaultPrompts(templates, versions);

    const all = await versions.listByTemplate(template.id);
    expect(all.map((v) => [v.version, v.status])).toEqual([
      ['1.0.0', 'deprecated'],
      ['1.1.0', 'active'],
    ]);
    expect(all[1]!.hash).toBe(stored.hash);
  });

  it('gives every built-in prompt variables it can be rendered with', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const agent = (await templates.findByName(null, 'agent.run'))!;
    const active = (await versions.findActive(agent.id))!;
    const result = renderPrompt(active, {
      toolGuide: 'Call list_personas first.',
      goal: 'Make a video.',
    });
    expect(result.rendered).toContain('Call list_personas first.');
    expect(result.rendered).toContain('Make a video.');
    expect(result.systemPrompt).toContain('production agent');
  });
  it('tells the short script how much text fits in the video', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const short = (await templates.findByName(null, 'scripts.generate'))!;
    const active = (await versions.findActive(short.id))!;
    const variables: Record<string, unknown> = {
      idea: { title: 'Small models', summary: 'Why they matter.' },
      durationTargetSec: 30,
      beatCount: 3,
      wordsPerBeat: 15,
      wordBudget: 70,
      sceneGuide: 'No person appears in the images.',
      tone: 'casual',
      language: 'en',
    };
    const result = renderPrompt(active, variables);
    expect(result.rendered).toContain('exactly 3 beats');
    expect(result.rendered).toContain('about 70 words');
    // The scene of the one image, and whether the presenter is in it.
    expect(result.systemPrompt).toContain('"imagePrompt": string');
    expect(result.rendered).toContain('No person appears in the images.');
    expect(result.rendered).toContain('The imagePrompt MUST be in English');
    expect(result.rendered).not.toContain('{{');
    // The rule of thumb it replaces counted 180 words a minute.
    expect(result.systemPrompt).not.toContain('15 words per 5 seconds');
    expect(result.systemPrompt).toContain('140 words a minute');

    delete variables['beatCount'];
    expect(() => renderPrompt(active, variables)).toThrow(ValidationError);
  });

  it('asks for the scene of a short video before its narration', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const short = (await templates.findByName(null, 'scripts.generate'))!;
    const active = (await versions.findActive(short.id))!;
    // A small model stops after the fields it knows, so the new one goes first.
    const system = active.systemPrompt ?? '';
    expect(system.indexOf('"imagePrompt"')).toBeGreaterThan(-1);
    expect(system.indexOf('"imagePrompt"')).toBeLessThan(system.indexOf('"hook"'));
    expect(active.userTemplate.indexOf('First write the imagePrompt')).toBeLessThan(
      active.userTemplate.indexOf('Then write the hook'),
    );
  });

  it('has a prompt that asks for the scene alone', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const scene = (await templates.findByName(null, 'scripts.scene'))!;
    const active = (await versions.findActive(scene.id))!;
    const result = renderPrompt(active, {
      narration: 'Small models run on a laptop.',
      sceneGuide: 'No person appears in the images.',
    });
    expect(result.rendered).toContain('Small models run on a laptop.');
    expect(result.rendered).toContain('No person appears in the images.');
    expect(result.rendered).not.toContain('{{');
    expect(() => renderPrompt(active, { narration: 'x' })).toThrow(ValidationError);
  });

  it('tells the long-form script how much text fits in the video', async () => {
    const { templates, versions } = stores();
    await seedDefaultPrompts(templates, versions);
    const longForm = (await templates.findByName(null, 'scripts.generate-long-form'))!;
    const active = (await versions.findActive(longForm.id))!;
    const variables = {
      idea: { title: 'The Silk Road', summary: 'How it began.' },
      durationTargetSec: 60,
      shotCount: 4,
      beatCount: 6,
      wordsPerBeat: 19,
      wordBudget: 140,
      sceneGuide: 'The presenter appears in every image.',
      tone: 'casual',
      language: 'en',
    };
    const result = renderPrompt(active, variables);
    expect(result.rendered).toContain('exactly 6 beats');
    expect(result.rendered).toContain('about 19 words each');
    expect(result.rendered).toContain('about 140 words');
    expect(result.rendered).toContain('The presenter appears in every image.');
    expect(result.rendered).not.toContain('{{');

    // Without the figures the prompt would ask for "exactly beats".
    const withoutBudget: Record<string, unknown> = { ...variables };
    delete withoutBudget['wordBudget'];
    expect(() => renderPrompt(active, withoutBudget)).toThrow(ValidationError);
  });
});

describe('PromptRegistry', () => {
  let registry: PromptRegistry;
  let templates: PromptTemplateRepository;
  let versions: PromptVersionRepository;
  let templateId: string;

  beforeEach(async () => {
    ({ templates, versions } = stores());
    registry = new PromptRegistry(templates, versions);
    await seedDefaultPrompts(templates, versions);
    templateId = (await templates.findByName(null, 'ideas.generate'))!.id;
  });

  const draft = (number: string) =>
    registry.createVersion({
      templateId,
      version: number,
      userTemplate: 'Ideas about {{themes}}.',
      variableSchema: { properties: { themes: { type: 'array' } } },
    });

  it('resolves the active version of a template', async () => {
    expect(await registry.resolve('ideas.generate', { tenantId: null })).toMatchObject({
      version: '1.0.0',
      status: 'active',
    });
    await expect(registry.resolve('no.such', { tenantId: null })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('resolves a pinned version, also one that is not active', async () => {
    await draft('2.0.0');
    const pinned = await registry.resolve('ideas.generate', {
      tenantId: null,
      pinnedVersion: '2.0.0',
    });
    expect(pinned).toMatchObject({ version: '2.0.0', status: 'draft' });
    await expect(
      registry.resolve('ideas.generate', { tenantId: null, pinnedVersion: '9.9.9' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('creates a version as a draft, once for each number', async () => {
    const created = await draft('2.0.0');
    expect(created).toMatchObject({ status: 'draft', version: '2.0.0', templateId });
    expect(created.hash).toBe(hashTemplateBody(undefined, 'Ideas about {{themes}}.'));
    await expect(draft('2.0.0')).rejects.toBeInstanceOf(ValidationError);
    await expect(draft('1.0.0')).rejects.toThrow(/already exists/);
  });

  it('refuses a version for a template that does not exist', async () => {
    await expect(
      registry.createVersion({
        templateId: 'pt_missing',
        version: '1.0.0',
        userTemplate: 'x',
        variableSchema: {},
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('activates a version and deprecates the one that was active', async () => {
    const created = await draft('2.0.0');
    await registry.activate(created.id);
    expect((await registry.listVersions(templateId)).map((v) => [v.version, v.status])).toEqual([
      ['1.0.0', 'deprecated'],
      ['2.0.0', 'active'],
    ]);
    expect((await registry.resolve('ideas.generate', { tenantId: null })).version).toBe('2.0.0');
    await expect(registry.activate('pv_missing')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('stages a draft, and only a draft', async () => {
    const created = await draft('2.0.0');
    expect((await registry.stage(created.id)).status).toBe('staged');
    await expect(registry.stage(created.id)).rejects.toBeInstanceOf(ValidationError);
  });

  it('renders the active version of a template', async () => {
    const result = await registry.render(
      'agent.run',
      { toolGuide: 'guide', goal: 'goal' },
      { tenantId: null },
    );
    expect(result).toMatchObject({ templateVersion: '1.0.0' });
    await expect(
      registry.render('agent.run', { goal: 'no guide' }, { tenantId: null }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('lists the templates of a category', async () => {
    const agent = await registry.filter('agent', null);
    expect(agent.map((t) => t.name)).toEqual(['agent.run']);
    expect((await registry.listTemplates(null)).length).toBeGreaterThan(agent.length);
  });
});
