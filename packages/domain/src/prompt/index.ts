import type { Uuid } from '@aivg/core';
import type { AuditMeta } from '../shared/index.js';

export type PromptCategory =
  | 'persona'
  | 'ideas'
  | 'scripts'
  | 'images'
  | 'voice'
  | 'video'
  | 'captions'
  | 'analytics'
  | 'optimization'
  | 'compliance'
  | 'agent';

export type PromptVersionStatus = 'draft' | 'staged' | 'active' | 'deprecated';

export interface PromptTestCase {
  name: string;
  variables: Record<string, unknown>;
  expectsKeys?: string[];
}

export interface PromptTemplate extends AuditMeta {
  id: Uuid;
  tenantId: Uuid | null;
  name: string;
  category: PromptCategory;
  description: string;
}

export interface PromptVersion extends AuditMeta {
  id: Uuid;
  templateId: Uuid;
  version: string;
  status: PromptVersionStatus;
  systemPrompt?: string;
  userTemplate: string;
  variableSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  testCases: PromptTestCase[];
  hash: string;
}

export interface OptimizationProposal extends AuditMeta {
  id: Uuid;
  tenantId: Uuid;
  personaId: Uuid;
  templateName: string;
  rationale: string;
  proposedChanges: Record<string, unknown>;
  status: 'draft' | 'staged' | 'activated' | 'dismissed';
  evidencePostIds: string[];
  score: number;
}
