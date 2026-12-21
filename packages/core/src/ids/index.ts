import { randomUUID } from 'node:crypto';

export type Uuid = string;

export function newUuid(): Uuid {
  return randomUUID();
}

export function newPrefixedId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

export const idPrefix = {
  tenant: 't',
  persona: 'p',
  personaVersion: 'pv',
  contentIdea: 'i',
  script: 's',
  asset: 'a',
  renderJob: 'rj',
  pipelineRun: 'r',
  job: 'j',
  schedule: 'sch',
  publishedPost: 'pp',
  reviewTask: 'rev',
  costRecord: 'cr',
} as const;

export type IdPrefix = (typeof idPrefix)[keyof typeof idPrefix];
