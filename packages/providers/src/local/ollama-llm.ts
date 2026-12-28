import { TransientError, ValidationError, newPrefixedId, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  LLMChatInput,
  LLMChatMessage,
  LLMChatOutput,
  LLMToolCall,
  LLMClassifyInput,
  LLMClassifyOutput,
  LLMProvider,
  LLMStructuredInput,
  LLMStructuredOutput,
  LLMTextInput,
  LLMTextOutput,
} from '../capabilities/llm.js';

export interface LocalOllamaProviderOptions {
  /**
   * Base URL of the Ollama HTTP server. Default
   * matches the docker-compose binding (127.0.0.1:11434).
   */
  baseUrl: string;
  /**
   * Default model name (e.g. `llama3.2:3b`, `qwen2.5:3b`). Used when
   * the call doesn't pass a `modelHint`. Must be already present in
   * the local cache (`docker exec aivg-ollama ollama pull <model>`).
   */
  defaultModel: string;
  /**
   * HTTP timeout (ms). On CPU mode a 3 B-model script can take ~30 s;
   * 120 s default leaves room for longer prompts.
   */
  timeoutMs?: number;
  /**
   * Default sampling temperature when the call doesn't specify.
   * Ollama defaults to 0.8; we pass through callers' values.
   */
  defaultTemperature?: number;
  logger?: Logger;
}

interface OllamaGenerateRequest {
  model: string;
  prompt: string;
  system?: string;
  stream: false;
  options?: {
    temperature?: number;
    num_predict?: number;
  };
  format?: 'json';
}

interface OllamaGenerateResponse {
  model: string;
  response: string;
  done: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

/** A message of `POST /api/chat`, in a request or in the response. */
interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** In a response: the calls the model asks for. `arguments` is an object. */
  tool_calls?: Array<{ id?: string; function: { name: string; arguments: unknown } }>;
  /** In a `tool` message: the tool whose result this is. */
  tool_name?: string;
  thinking?: string;
}

interface OllamaChatRequest {
  model: string;
  messages: OllamaChatMessage[];
  tools?: Array<{
    type: 'function';
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }>;
  stream: false;
  options?: { temperature?: number; num_predict?: number };
}

interface OllamaChatResponse {
  model: string;
  message: OllamaChatMessage;
  done: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

/**
 * HTTP adapter for a locally-running Ollama instance.
 *
 * Implements the canonical LLMProvider contract:
 *   - generateText:       POST /api/generate {stream:false}
 *   - generateStructured: POST /api/generate {stream:false, format:'json'}
 *   - classify:           generateText constrained to the label set, then
 *                          parses the response.
 *   - chat:               POST /api/chat {stream:false, tools}. The model
 *                          must support tool calling.
 *
 * Falls back to the mock provider via the router fallback chain when
 * unreachable.
 */
export class LocalOllamaProvider implements LLMProvider {
  readonly capability = 'llm' as const;
  readonly vendor = 'local-ollama';
  private readonly options: Required<
    Pick<LocalOllamaProviderOptions, 'baseUrl' | 'defaultModel' | 'timeoutMs'>
  > &
    LocalOllamaProviderOptions;

  constructor(options: LocalOllamaProviderOptions) {
    this.options = {
      timeoutMs: 120_000,
      ...options,
    };
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: [this.options.defaultModel],
      maxConcurrent: 2,
      notes: `Local Ollama HTTP adapter (default model=${this.options.defaultModel}). Falls back to mock when unreachable.`,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const res = await this.fetch('/api/tags', { method: 'GET' });
      return { healthy: res.ok, checkedAt: new Date().toISOString() };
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
    const model = input.modelHint ?? this.options.defaultModel;
    const body: OllamaChatRequest = {
      model,
      messages: [
        ...(input.systemPrompt !== undefined
          ? [{ role: 'system' as const, content: input.systemPrompt }]
          : []),
        ...input.messages.flatMap((message) => this.toOllamaMessages(message)),
      ],
      ...(input.tools !== undefined &&
        input.tools.length > 0 && {
          tools: input.tools.map((tool) => ({
            type: 'function' as const,
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.inputSchema,
            },
          })),
        }),
      stream: false,
      options: {
        // A low temperature keeps tool calls well formed on small models.
        temperature: this.options.defaultTemperature ?? 0.2,
        ...(input.maxTokens !== undefined && { num_predict: input.maxTokens }),
      },
    };

    const data = await this.post<OllamaChatResponse>('/api/chat', body, model);
    // Newer versions of Ollama give each call an id. When there is none, one
    // is made here to tie the call to its result.
    const toolCalls: LLMToolCall[] = (data.message.tool_calls ?? []).map((call) => ({
      id: call.id ?? newPrefixedId('tc'),
      name: call.function.name,
      input: parseArguments(call.function.arguments),
    }));
    const inputTokens = data.prompt_eval_count ?? 0;
    const outputTokens = data.eval_count ?? 0;
    return {
      data: {
        message: {
          role: 'assistant',
          content: data.message.content ?? '',
          ...(toolCalls.length > 0 && { toolCalls }),
          providerState: { vendor: this.vendor, raw: data.message },
        },
        stopReason:
          toolCalls.length > 0
            ? 'tool_calls'
            : data.done_reason === 'length'
              ? 'max_tokens'
              : data.done_reason === 'stop' || data.done_reason === undefined
                ? 'end'
                : 'error',
        inputTokens,
        outputTokens,
        model: data.model,
      },
      telemetry: {
        vendor: this.vendor,
        model: data.model,
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: inputTokens,
        outputUnits: outputTokens,
        unitType: 'tokens',
      },
    };
  }

  /**
   * A turn of this adapter goes back exactly as Ollama returned it. A turn
   * that came from elsewhere is rebuilt from its text and its tool calls.
   */
  private toOllamaMessages(message: LLMChatMessage): OllamaChatMessage[] {
    if (message.role === 'user') return [{ role: 'user', content: message.content }];
    if (message.role === 'tool') {
      return message.results.map((result) => ({
        role: 'tool',
        content: result.content,
        tool_name: result.toolName,
      }));
    }
    if (message.providerState?.vendor === this.vendor) {
      return [message.providerState.raw as OllamaChatMessage];
    }
    return [
      {
        role: 'assistant',
        content: message.content,
        ...(message.toolCalls !== undefined &&
          message.toolCalls.length > 0 && {
            tool_calls: message.toolCalls.map((call) => ({
              function: { name: call.name, arguments: call.input },
            })),
          }),
      },
    ];
  }

  async generateText(input: LLMTextInput): Promise<ProviderResult<LLMTextOutput>> {
    const startedAt = Date.now();
    const model = input.modelHint ?? this.options.defaultModel;
    const body: OllamaGenerateRequest = {
      model,
      prompt: input.prompt,
      stream: false,
      ...(input.systemPrompt !== undefined && { system: input.systemPrompt }),
      options: {
        temperature: input.temperature ?? this.options.defaultTemperature ?? 0.8,
        ...(input.maxTokens !== undefined && { num_predict: input.maxTokens }),
      },
    };

    const data = await this.callGenerate(body);
    return {
      data: {
        content: data.response,
        // Ollama reports `done_reason` as 'stop'/'length'/'load' in newer
        // versions; map to our taxonomy. Older versions just return done:true
        // with no reason — assume 'stop'.
        finishReason:
          data.done_reason === 'length'
            ? 'length'
            : data.done_reason === 'stop' || data.done_reason === undefined
              ? 'stop'
              : 'error',
        inputTokens: data.prompt_eval_count ?? 0,
        outputTokens: data.eval_count ?? 0,
        model: data.model,
      },
      telemetry: {
        vendor: this.vendor,
        model: data.model,
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: data.prompt_eval_count ?? 0,
        outputUnits: data.eval_count ?? 0,
        unitType: 'tokens',
      },
    };
  }

  async generateStructured<T>(
    input: LLMStructuredInput<T>,
  ): Promise<ProviderResult<LLMStructuredOutput<T>>> {
    const startedAt = Date.now();
    const model = input.modelHint ?? this.options.defaultModel;
    const body: OllamaGenerateRequest = {
      model,
      prompt: input.prompt,
      stream: false,
      // Ollama's `format: 'json'` constrains the model to emit valid JSON.
      // The schema isn't enforced by Ollama (no JSON-Schema validation),
      // so the caller's `parse()` is still authoritative.
      format: 'json',
      ...(input.systemPrompt !== undefined && { system: input.systemPrompt }),
      options: {
        temperature: input.temperature ?? this.options.defaultTemperature ?? 0.3,
        ...(input.maxTokens !== undefined && { num_predict: input.maxTokens }),
      },
    };

    const data = await this.callGenerate(body);
    let parsed: T;
    try {
      parsed = input.parse(data.response);
    } catch (error: unknown) {
      throw new ValidationError(
        `Ollama structured response failed to parse against ${input.schemaName}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
    return {
      data: {
        data: parsed,
        inputTokens: data.prompt_eval_count ?? 0,
        outputTokens: data.eval_count ?? 0,
        model: data.model,
      },
      telemetry: {
        vendor: this.vendor,
        model: data.model,
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: data.prompt_eval_count ?? 0,
        outputUnits: data.eval_count ?? 0,
        unitType: 'tokens',
      },
    };
  }

  async classify(input: LLMClassifyInput): Promise<ProviderResult<LLMClassifyOutput>> {
    const startedAt = Date.now();
    const model = input.modelHint ?? this.options.defaultModel;
    if (input.labels.length === 0) {
      throw new ValidationError('Ollama classify: at least one label required');
    }
    // Constrain the model to emit one of the labels by spelling out the
    // choice in the system prompt + low temperature. We don't get true
    // probabilities from Ollama; report a default confidence based on
    // exact match.
    const labelList = input.labels.map((l) => `- ${l}`).join('\n');
    const systemPrompt =
      (input.systemPrompt ?? '') +
      `\n\nClassify the input into EXACTLY ONE of these labels (reply with the label string only, no explanation):\n${labelList}`;
    const body: OllamaGenerateRequest = {
      model,
      prompt: input.prompt,
      system: systemPrompt,
      stream: false,
      options: { temperature: 0 },
    };
    const data = await this.callGenerate(body);
    const raw = data.response.trim();
    const exactMatch = input.labels.find((l) => l === raw);
    const fuzzyMatch =
      exactMatch ?? input.labels.find((l) => raw.toLowerCase().includes(l.toLowerCase()));
    const label = fuzzyMatch ?? input.labels[0]!;
    return {
      data: {
        label,
        confidence: exactMatch ? 0.9 : fuzzyMatch ? 0.6 : 0.2,
        model: data.model,
      },
      telemetry: {
        vendor: this.vendor,
        model: data.model,
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: data.prompt_eval_count ?? 0,
        outputUnits: data.eval_count ?? 0,
        unitType: 'tokens',
      },
    };
  }

  private async callGenerate(body: OllamaGenerateRequest): Promise<OllamaGenerateResponse> {
    return this.post<OllamaGenerateResponse>('/api/generate', body, body.model);
  }

  private async post<T>(path: string, body: unknown, model: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetch(path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      });
    } catch (error: unknown) {
      throw error instanceof Error
        ? new TransientError(`Ollama HTTP error: ${error.message}`, { cause: error })
        : new TransientError('Ollama HTTP error');
    }
    if (!res.ok) {
      // 404 from /api/generate typically means the requested model isn't
      // pulled. Surface as a Validation error (operator action required —
      // run `./scripts/pull.sh <model>`), not a Transient (no point
      // retrying).
      const text = await res.text();
      if (res.status === 404) {
        throw new ValidationError(
          `Ollama: model not found (status 404). Pull it with \`docker exec aivg-ollama ollama pull ${model}\`. Detail: ${text.slice(0, 200)}`,
        );
      }
      // A 400 is a request Ollama will never accept, for example tools sent
      // to a model that cannot call them. Retrying does not help.
      if (res.status === 400) {
        throw new ValidationError(
          `Ollama refused the request to ${path} for model ${model} (status 400): ${text.slice(0, 200)}`,
        );
      }
      throw new TransientError(`Ollama ${path} failed (${res.status}): ${text.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  private async fetch(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    try {
      return await fetch(`${this.options.baseUrl.replace(/\/$/, '')}${path}`, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Ollama sends the arguments of a call as an object. Some models send text. */
function parseArguments(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return isRecord(raw) ? raw : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
