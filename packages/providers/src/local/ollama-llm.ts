import { TransientError, ValidationError, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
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

/**
 * HTTP adapter for a locally-running Ollama instance.
 *
 * Implements the canonical LLMProvider contract:
 *   - generateText:       POST /api/generate {stream:false}
 *   - generateStructured: POST /api/generate {stream:false, format:'json'}
 *   - classify:           generateText constrained to the label set, then
 *                          parses the response.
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
          data.done_reason === 'length' ? 'length'
          : data.done_reason === 'stop' || data.done_reason === undefined ? 'stop'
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
    let res: Response;
    try {
      res = await this.fetch('/api/generate', {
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
          `Ollama: model not found (status 404). Pull it with \`docker exec aivg-ollama ollama pull ${body.model}\`. Detail: ${text.slice(0, 200)}`,
        );
      }
      throw new TransientError(`Ollama generate failed (${res.status}): ${text.slice(0, 200)}`);
    }
    return (await res.json()) as OllamaGenerateResponse;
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
