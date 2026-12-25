import Anthropic from '@anthropic-ai/sdk';
import {
  AuthExpiredError,
  ContentRefusedError,
  FatalError,
  RateLimitedError,
  TransientError,
  ValidationError,
  type Logger,
} from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  LLMChatInput,
  LLMChatMessage,
  LLMChatOutput,
  LLMChatStopReason,
  LLMClassifyInput,
  LLMClassifyOutput,
  LLMProvider,
  LLMStructuredInput,
  LLMStructuredOutput,
  LLMTextInput,
  LLMTextOutput,
  LLMToolCall,
} from '../capabilities/llm.js';

/** USD for one million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  /** Reading tokens from the prompt cache. Default: a tenth of `input`. */
  cacheRead?: number;
  /** Above this many prompt tokens the model has another price. */
  longPrompt?: { aboveTokens: number; input: number; output: number };
}

/**
 * Prices of the Claude API, used to estimate what a call cost from its token
 * counts. They change: set `price` in the options to override the table, and
 * check https://platform.claude.com/docs/en/about-claude/pricing.
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    longPrompt: { aboveTokens: 100_000, input: 0.5, output: 2.5 },
  },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
};

/** Writing to the prompt cache costs this much more than a plain input token. */
const CACHE_WRITE_MULTIPLIER = 1.25;

export const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';

/** The part of the SDK client this adapter uses. Tests pass a stand-in. */
export type AnthropicClient = Pick<Anthropic, 'messages' | 'models'>;

export interface AnthropicLLMProviderOptions {
  /**
   * The API key. When it is left out the SDK looks for credentials itself:
   * `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, or a profile from
   * `ant auth login`.
   */
  apiKey?: string;
  /** The model used when a call names none. Default: the current Haiku. */
  defaultModel?: string;
  /** The most tokens one answer may have. Default 16000. */
  maxTokens?: number;
  /** How much the model thinks and writes. Left out, the model's default. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** How long one request may take, in milliseconds. Default 10 minutes. */
  timeoutMs?: number;
  /** Replaces the price table for the default model. */
  price?: ModelPrice;
  logger?: Logger;
  /** Replaces the SDK client. Used by the tests. */
  client?: AnthropicClient;
}

/**
 * Claude through the official SDK and the Messages API. It is the one
 * provider of the project that is not local: it sends the prompt to a hosted
 * model and each call costs money, which the adapter reports so that the
 * cost ledger and the spending caps see it.
 *
 * Sampling settings such as `temperature` are not sent: the current models
 * reject them. The depth of the answer is set with `effort`.
 */
export class AnthropicLLMProvider implements LLMProvider {
  readonly capability = 'llm' as const;
  readonly vendor = 'anthropic';
  private readonly client: AnthropicClient;
  private readonly defaultModel: string;
  private readonly maxTokens: number;
  private readonly warnedModels = new Set<string>();

  constructor(private readonly options: AnthropicLLMProviderOptions = {}) {
    this.defaultModel = options.defaultModel ?? DEFAULT_ANTHROPIC_MODEL;
    this.maxTokens = options.maxTokens ?? 16_000;
    this.client =
      options.client ??
      new Anthropic({
        ...(options.apiKey !== undefined && { apiKey: options.apiKey }),
        ...(options.timeoutMs !== undefined && { timeout: options.timeoutMs }),
      });
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: [this.defaultModel],
      maxConcurrent: 4,
      notes: `Claude API through the official SDK (default model=${this.defaultModel}). A paid, hosted model.`,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      await this.client.models.retrieve(this.defaultModel);
      return { healthy: true, checkedAt: new Date().toISOString() };
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async chat(input: LLMChatInput): Promise<ProviderResult<LLMChatOutput>> {
    const startedAt = Date.now();
    const tools: Anthropic.Tool[] = (input.tools ?? []).map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as Anthropic.Tool.InputSchema,
    }));

    const response = await this.create({
      model: input.modelHint ?? this.defaultModel,
      max_tokens: input.maxTokens ?? this.maxTokens,
      // The tools, the system prompt and the earlier turns repeat on every
      // request of a loop, so they are cached.
      cache_control: { type: 'ephemeral' },
      ...(input.systemPrompt !== undefined && { system: input.systemPrompt }),
      ...(tools.length > 0 && { tools }),
      messages: input.messages.map((message) => this.toMessageParam(message)),
    });

    // The calls are valid only when the model stopped to make them.
    const toolCalls: LLMToolCall[] =
      response.stop_reason === 'tool_use'
        ? response.content
            .filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use')
            .map((block) => ({
              id: block.id,
              name: block.name,
              input: isRecord(block.input) ? block.input : {},
            }))
        : [];

    const usage = this.readUsage(response);
    return {
      data: {
        message: {
          role: 'assistant',
          content: textOf(response),
          ...(toolCalls.length > 0 && { toolCalls }),
          // The whole turn goes back unchanged on the next request: it can
          // hold reasoning blocks that only this model can read.
          providerState: { vendor: this.vendor, raw: response.content },
        },
        stopReason: toStopReason(response.stop_reason),
        inputTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        model: response.model,
      },
      telemetry: this.telemetry(response, usage, startedAt),
    };
  }

  async generateText(input: LLMTextInput): Promise<ProviderResult<LLMTextOutput>> {
    const startedAt = Date.now();
    const response = await this.create({
      model: input.modelHint ?? this.defaultModel,
      max_tokens: input.maxTokens ?? this.maxTokens,
      ...(input.systemPrompt !== undefined && { system: input.systemPrompt }),
      messages: [{ role: 'user', content: input.prompt }],
    });
    const usage = this.readUsage(response);
    return {
      data: {
        content: textOf(response),
        finishReason:
          response.stop_reason === 'end_turn' || response.stop_reason === 'stop_sequence'
            ? 'stop'
            : response.stop_reason === 'max_tokens'
              ? 'length'
              : response.stop_reason === 'refusal'
                ? 'content_refused'
                : 'error',
        inputTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        model: response.model,
      },
      telemetry: this.telemetry(response, usage, startedAt),
    };
  }

  async generateStructured<T>(
    input: LLMStructuredInput<T>,
  ): Promise<ProviderResult<LLMStructuredOutput<T>>> {
    const result = await this.generateText({
      ...input,
      systemPrompt: [
        input.systemPrompt,
        'Answer with one JSON object and nothing else: no text before or after it, and no code fence.',
      ]
        .filter((part) => part !== undefined)
        .join('\n\n'),
    });
    if (result.data.finishReason === 'content_refused') {
      throw new ContentRefusedError(`The model declined the ${input.schemaName} request.`);
    }
    return {
      data: {
        data: input.parse(result.data.content),
        inputTokens: result.data.inputTokens,
        outputTokens: result.data.outputTokens,
        model: result.data.model,
      },
      telemetry: result.telemetry,
    };
  }

  async classify(input: LLMClassifyInput): Promise<ProviderResult<LLMClassifyOutput>> {
    const result = await this.generateText({
      ...input,
      prompt: `${input.prompt}\n\nAnswer with exactly one of these labels and nothing else: ${input.labels.join(', ')}`,
      maxTokens: input.maxTokens ?? 1_000,
    });
    const answer = result.data.content.trim().toLowerCase();
    const exact = input.labels.find((candidate) => answer === candidate.toLowerCase());
    return {
      data: {
        label: exact ?? findLabelAsWord(answer, input.labels) ?? 'unknown',
        confidence: exact !== undefined ? 0.9 : 0.5,
        model: result.data.model,
      },
      telemetry: result.telemetry,
    };
  }

  private async create(
    params: Anthropic.MessageCreateParamsNonStreaming,
  ): Promise<Anthropic.Message> {
    try {
      return await this.client.messages.create({
        ...params,
        ...(this.options.effort !== undefined && {
          output_config: { effort: this.options.effort },
        }),
      });
    } catch (error: unknown) {
      throw toAppError(error);
    }
  }

  /**
   * A turn of this adapter goes back exactly as the API returned it. The
   * results of the tools of one turn go together in a single user message.
   */
  private toMessageParam(message: LLMChatMessage): Anthropic.MessageParam {
    if (message.role === 'user') return { role: 'user', content: message.content };
    if (message.role === 'tool') {
      const results: Anthropic.ToolResultBlockParam[] = message.results.map((result) => ({
        type: 'tool_result',
        tool_use_id: result.toolCallId,
        content: result.content,
        ...(result.isError === true && { is_error: true }),
      }));
      return { role: 'user', content: results };
    }
    if (message.providerState?.vendor === this.vendor) {
      return {
        role: 'assistant',
        content: message.providerState.raw as Anthropic.ContentBlockParam[],
      };
    }
    const blocks: Anthropic.ContentBlockParam[] = [
      ...(message.content !== '' ? [{ type: 'text' as const, text: message.content }] : []),
      ...(message.toolCalls ?? []).map((call) => ({
        type: 'tool_use' as const,
        id: call.id,
        name: call.name,
        input: call.input,
      })),
    ];
    return { role: 'assistant', content: blocks };
  }

  private readUsage(response: Anthropic.Message): Usage {
    const cacheWrite = response.usage.cache_creation_input_tokens ?? 0;
    const cacheRead = response.usage.cache_read_input_tokens ?? 0;
    return {
      inputTokens: response.usage.input_tokens,
      cacheWriteTokens: cacheWrite,
      cacheReadTokens: cacheRead,
      promptTokens: response.usage.input_tokens + cacheWrite + cacheRead,
      outputTokens: response.usage.output_tokens,
    };
  }

  private telemetry(
    response: Anthropic.Message,
    usage: Usage,
    startedAt: number,
  ): ProviderResult<unknown>['telemetry'] {
    return {
      vendor: this.vendor,
      model: response.model,
      latencyMs: Date.now() - startedAt,
      costUSD: estimateCostUSD(usage, this.priceOf(response.model)),
      inputUnits: usage.promptTokens,
      outputUnits: usage.outputTokens,
      unitType: 'tokens',
    };
  }

  private priceOf(model: string): ModelPrice {
    if (this.options.price !== undefined && model === this.defaultModel) return this.options.price;
    const known = MODEL_PRICES[model];
    if (known !== undefined) return known;
    // An unknown model is counted at the highest price of the table, so that
    // a spending cap stops early and not late.
    if (!this.warnedModels.has(model)) {
      this.warnedModels.add(model);
      this.options.logger?.warn(
        { model },
        'no price for this model; its cost is estimated with the highest known price',
      );
    }
    return Object.values(MODEL_PRICES).reduce((a, b) => (b.input > a.input ? b : a));
  }
}

interface Usage {
  /** Prompt tokens that were not served from or written to the cache. */
  inputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  /** All the tokens of the prompt. */
  promptTokens: number;
  outputTokens: number;
}

/** What a call cost, from its token counts and the price of its model. */
export function estimateCostUSD(usage: Usage, price: ModelPrice): number {
  const long = price.longPrompt;
  const tier =
    long !== undefined && usage.promptTokens > long.aboveTokens
      ? { input: long.input, output: long.output }
      : { input: price.input, output: price.output };
  // The cache read price of the table belongs to the standard tier.
  const cacheRead =
    tier.input === price.input ? (price.cacheRead ?? tier.input / 10) : tier.input / 10;
  const perToken =
    usage.inputTokens * tier.input +
    usage.cacheWriteTokens * tier.input * CACHE_WRITE_MULTIPLIER +
    usage.cacheReadTokens * cacheRead +
    usage.outputTokens * tier.output;
  return perToken / 1_000_000;
}

function textOf(response: Anthropic.Message): string {
  return response.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

function toStopReason(reason: Anthropic.Message['stop_reason']): LLMChatStopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end';
    case 'tool_use':
      return 'tool_calls';
    case 'max_tokens':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    default:
      return 'error';
  }
}

/**
 * Turn an SDK error into one of the app's error classes, which tell the
 * router whether to retry. The SDK has already retried what it could.
 */
function toAppError(error: unknown): Error {
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new AuthExpiredError(
      `The Claude API refused the credentials (HTTP ${error.status}). Sign in with "ant auth login" or set ANTHROPIC_API_KEY.`,
      { cause: error },
    );
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new RateLimitedError(`The Claude API is rate limiting requests: ${error.message}`, {
      cause: error,
    });
  }
  if (
    error instanceof Anthropic.BadRequestError ||
    error instanceof Anthropic.NotFoundError ||
    error instanceof Anthropic.UnprocessableEntityError
  ) {
    return new ValidationError(`The Claude API did not accept the request: ${error.message}`, {
      cause: error,
    });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new TransientError(`Could not reach the Claude API: ${error.message}`, { cause: error });
  }
  if (error instanceof Anthropic.InternalServerError) {
    return new TransientError(`The Claude API failed (HTTP ${error.status}): ${error.message}`, {
      cause: error,
    });
  }
  if (error instanceof Anthropic.APIError) {
    return new FatalError(
      `The Claude API returned an error (HTTP ${error.status}): ${error.message}`,
      {
        cause: error,
      },
    );
  }
  if (error instanceof Anthropic.AnthropicError) {
    // Raised before a request is sent, for example when there are no
    // credentials at all.
    return new AuthExpiredError(
      `The Claude API client could not send the request: ${error.message} Sign in with "ant auth login" or set ANTHROPIC_API_KEY.`,
      { cause: error },
    );
  }
  return error instanceof Error ? error : new FatalError(String(error));
}

/**
 * The label a longer answer names, as a whole word: "unsafe" must not count
 * as "safe". When several appear, the longest wins.
 */
function findLabelAsWord(answer: string, labels: readonly string[]): string | undefined {
  return [...labels]
    .sort((a, b) => b.length - a.length)
    .find((label) => {
      const escaped = label.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(answer);
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
