import type { Adapter, CallContext, ProviderResult } from '../common.js';

export interface LLMTextInput {
  systemPrompt?: string;
  prompt: string;
  modelHint?: string;
  temperature?: number;
  maxTokens?: number;
  context: CallContext;
}

export interface LLMTextOutput {
  content: string;
  finishReason: 'stop' | 'length' | 'content_refused' | 'error';
  inputTokens: number;
  outputTokens: number;
  model: string;
}

export interface LLMStructuredInput<T> extends LLMTextInput {
  schemaName: string;
  schema: unknown;
  parse: (raw: string) => T;
}

export interface LLMStructuredOutput<T> {
  data: T;
  inputTokens: number;
  outputTokens: number;
  model: string;
}

export interface LLMClassifyInput extends LLMTextInput {
  labels: string[];
}

export interface LLMClassifyOutput {
  label: string;
  confidence: number;
  model: string;
}

export interface LLMProvider extends Adapter {
  readonly capability: 'llm';
  generateText(input: LLMTextInput): Promise<ProviderResult<LLMTextOutput>>;
  generateStructured<T>(input: LLMStructuredInput<T>): Promise<ProviderResult<LLMStructuredOutput<T>>>;
  classify(input: LLMClassifyInput): Promise<ProviderResult<LLMClassifyOutput>>;
}
