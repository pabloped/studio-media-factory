import { createHash } from 'node:crypto';
import { ValidationError } from '@aivg/core';
import type { PromptVersion } from '@aivg/domain';

export interface RenderResult {
  rendered: string;
  systemPrompt?: string;
  templateId: string;
  templateVersion: string;
  hash: string;
}

const VAR_PATTERN = /\{\{\s*([\w.]+)\s*\}\}/g;

function getPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * Validates variables against the template's JSON-schema-like spec, then
 * substitutes `{{var}}` and `{{nested.var}}` references in the user template.
 * Pure function: never mutates inputs and never calls a vendor.
 */
export function renderPrompt(
  version: PromptVersion,
  variables: Record<string, unknown>,
): RenderResult {
  const schema = version.variableSchema as {
    required?: string[];
    properties?: Record<string, { type?: string }>;
    additionalProperties?: boolean;
  };
  const required = schema.required ?? [];
  const properties = schema.properties ?? {};
  const allowExtra = schema.additionalProperties !== false;

  const issues: { path: string; message: string }[] = [];
  for (const key of required) {
    if (variables[key] === undefined) issues.push({ path: key, message: 'required' });
  }
  for (const [key, value] of Object.entries(variables)) {
    const spec = properties[key];
    if (!spec) {
      if (!allowExtra) issues.push({ path: key, message: 'unexpected variable' });
      continue;
    }
    if (spec.type && typeof value !== spec.type && !(spec.type === 'array' && Array.isArray(value))) {
      issues.push({ path: key, message: `expected ${spec.type}` });
    }
  }
  if (issues.length > 0) {
    throw new ValidationError('Prompt variables failed validation', { details: { issues } });
  }

  const rendered = version.userTemplate.replace(VAR_PATTERN, (_match, path: string) => {
    const value = getPath(variables, path);
    if (value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return JSON.stringify(value);
  });

  const hash = createHash('sha256').update(rendered).digest('hex').slice(0, 16);
  return {
    rendered,
    ...(version.systemPrompt !== undefined && { systemPrompt: version.systemPrompt }),
    templateId: version.templateId,
    templateVersion: version.version,
    hash,
  };
}

export function hashTemplateBody(systemPrompt: string | undefined, userTemplate: string): string {
  return createHash('sha256').update(`${systemPrompt ?? ''}::${userTemplate}`).digest('hex');
}
