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

/** A tool the model may call. `inputSchema` is a JSON Schema object. */
export interface LLMToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** One call to a tool, asked for by the model. */
export interface LLMToolCall {
  /** Ties the call to its result. Unique within a conversation. */
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface LLMToolResult {
  toolCallId: string;
  toolName: string;
  /** What the tool returned, as text. Usually JSON. */
  content: string;
  isError?: boolean;
}

export interface LLMAssistantMessage {
  role: 'assistant';
  content: string;
  toolCalls?: LLMToolCall[];
  /**
   * The turn as the vendor returned it. Some vendors need it back unchanged
   * on the next request (reasoning blocks, for example), so the adapter that
   * produced it reads it again. Other adapters ignore it. It is opaque to
   * everything else.
   */
  providerState?: { vendor: string; raw: unknown };
}

/**
 * One turn of a conversation with tools. The results of every tool call of
 * one assistant turn travel together in a single `tool` message.
 */
export type LLMChatMessage =
  | { role: 'user'; content: string }
  | LLMAssistantMessage
  | { role: 'tool'; results: LLMToolResult[] };

export interface LLMChatInput {
  systemPrompt?: string;
  messages: LLMChatMessage[];
  /** The tools on offer. The model decides whether to call one. */
  tools?: LLMToolDefinition[];
  modelHint?: string;
  maxTokens?: number;
  context: CallContext;
}

/**
 * Why the model stopped.
 * - `end`: it finished its answer.
 * - `tool_calls`: it asks for the calls in `message.toolCalls`. Run them only
 *   in this case.
 * - `max_tokens`: it was cut off by the token limit.
 * - `refusal`: it declined the request.
 * - `error`: anything else.
 */
export type LLMChatStopReason = 'end' | 'tool_calls' | 'max_tokens' | 'refusal' | 'error';

export interface LLMChatOutput {
  message: LLMAssistantMessage;
  stopReason: LLMChatStopReason;
  inputTokens: number;
  outputTokens: number;
  model: string;
}

export interface LLMProvider extends Adapter {
  readonly capability: 'llm';
  /** One turn of a conversation in which the model may call tools. */
  chat(input: LLMChatInput): Promise<ProviderResult<LLMChatOutput>>;
  generateText(input: LLMTextInput): Promise<ProviderResult<LLMTextOutput>>;
  generateStructured<T>(
    input: LLMStructuredInput<T>,
  ): Promise<ProviderResult<LLMStructuredOutput<T>>>;
  classify(input: LLMClassifyInput): Promise<ProviderResult<LLMClassifyOutput>>;
}
