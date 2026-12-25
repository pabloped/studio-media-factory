import { NotFoundError, ValidationError } from '@aivg/core';
import type {
  PromptCategory,
  PromptTemplate,
  PromptTemplateRepository,
  PromptVersion,
  PromptVersionRepository,
  TenantId,
} from '@aivg/domain';
import { renderPrompt, type RenderResult } from './renderer.js';

export interface ResolveOptions {
  tenantId: TenantId | null;
  pinnedVersion?: string;
}

export class PromptRegistry {
  constructor(
    private readonly templates: PromptTemplateRepository,
    private readonly versions: PromptVersionRepository,
  ) {}

  async resolve(name: string, options: ResolveOptions): Promise<PromptVersion> {
    const template = await this.templates.findByName(options.tenantId, name);
    if (!template) throw new NotFoundError(`Prompt template not found: ${name}`);

    if (options.pinnedVersion) {
      const all = await this.versions.listByTemplate(template.id);
      const pinned = all.find((v) => v.version === options.pinnedVersion);
      if (!pinned) throw new NotFoundError(`Pinned version ${options.pinnedVersion} not found`);
      return pinned;
    }

    const active = await this.versions.findActive(template.id);
    if (!active) throw new NotFoundError(`No active version for template ${name}`);
    return active;
  }

  async render(
    name: string,
    variables: Record<string, unknown>,
    options: ResolveOptions,
  ): Promise<RenderResult> {
    const version = await this.resolve(name, options);
    return renderPrompt(version, variables);
  }

  async stage(versionId: string): Promise<PromptVersion> {
    const version = await this.versions.findById(versionId);
    if (!version) throw new NotFoundError('Version not found');
    if (version.status !== 'draft') {
      throw new ValidationError(`Can only stage draft versions; got ${version.status}`);
    }
    const updated: PromptVersion = { ...version, status: 'staged' };
    return this.versions.update(updated);
  }

  async activate(versionId: string): Promise<PromptVersion> {
    const version = await this.versions.findById(versionId);
    if (!version) throw new NotFoundError('Version not found');
    const allVersions = await this.versions.listByTemplate(version.templateId);
    for (const other of allVersions) {
      if (other.id !== version.id && other.status === 'active') {
        await this.versions.update({ ...other, status: 'deprecated' });
      }
    }
    return this.versions.update({ ...version, status: 'active' });
  }

  async listTemplates(tenantId: TenantId | null): Promise<PromptTemplate[]> {
    return this.templates.list(tenantId);
  }

  async listVersions(templateId: string): Promise<PromptVersion[]> {
    return this.versions.listByTemplate(templateId);
  }

  async createVersion(input: {
    templateId: string;
    version: string;
    systemPrompt?: string;
    userTemplate: string;
    variableSchema: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
  }): Promise<PromptVersion> {
    const template = await this.templates.findById(input.templateId);
    if (!template) throw new NotFoundError(`Prompt template not found: ${input.templateId}`);
    const existing = await this.versions.listByTemplate(input.templateId);
    if (existing.some((v) => v.version === input.version)) {
      throw new ValidationError(
        `Version ${input.version} of this template already exists. Use another number.`,
      );
    }
    const id = `pv_${Math.random().toString(36).slice(2, 14)}`;
    const hash = await import('node:crypto').then((c) =>
      c.createHash('sha256').update(`${input.systemPrompt ?? ''}::${input.userTemplate}`).digest('hex'),
    );
    const created: PromptVersion = {
      id,
      templateId: input.templateId,
      version: input.version,
      status: 'draft',
      ...(input.systemPrompt !== undefined && { systemPrompt: input.systemPrompt }),
      userTemplate: input.userTemplate,
      variableSchema: input.variableSchema,
      ...(input.outputSchema !== undefined && { outputSchema: input.outputSchema }),
      testCases: [],
      hash,
      createdAt: new Date().toISOString(),
    };
    return this.versions.create(created);
  }

  async filter(category: PromptCategory, tenantId: TenantId | null): Promise<PromptTemplate[]> {
    const all = await this.templates.list(tenantId);
    return all.filter((t) => t.category === category);
  }
}
