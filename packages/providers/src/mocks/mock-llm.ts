import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  LLMChatInput,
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
import { MOCK_VENDOR, fakeTelemetry } from './_helpers.js';

/** What the scripted model answers to one request. */
export interface MockChatReply {
  /** The text of the turn. */
  text?: string;
  /** Tool calls to ask for. When present the turn stops with `tool_calls`. */
  toolCalls?: Array<Omit<LLMToolCall, 'id'> & { id?: string }>;
  stopReason?: LLMChatOutput['stopReason'];
  /** What the call reports as its cost. Default 0. */
  costUSD?: number;
  inputTokens?: number;
  outputTokens?: number;
}

/** Decides the answer to each chat request. `turn` counts from 0. */
export type MockChatScript = (
  input: LLMChatInput,
  turn: number,
) => MockChatReply | Promise<MockChatReply>;

export class MockLLMProvider implements LLMProvider {
  readonly capability = 'llm' as const;
  readonly vendor = MOCK_VENDOR;
  private chatScript: MockChatScript | undefined;
  private chatTurn = 0;
  private structuredAnswers = new Map<string, string>();

  /**
   * Make `generateStructured` answer `json` for one schema, so that a test can
   * play a model that leaves a field out or writes too much. Passing
   * `undefined` brings the built-in answer back.
   */
  setStructuredAnswer(schemaName: string, json: string | undefined): void {
    if (json === undefined) this.structuredAnswers.delete(schemaName);
    else this.structuredAnswers.set(schemaName, json);
  }

  /**
   * Make `chat` follow a script, so that a test can play a model that calls
   * tools. Without a script, `chat` answers with a line of text and calls no
   * tool. Passing `undefined` removes the script.
   */
  setChatScript(script: MockChatScript | undefined): void {
    this.chatScript = script;
    this.chatTurn = 0;
  }

  async chat(input: LLMChatInput): Promise<ProviderResult<LLMChatOutput>> {
    const turn = this.chatTurn;
    this.chatTurn += 1;
    const lastUser = [...input.messages].reverse().find((m) => m.role === 'user');
    const reply: MockChatReply = this.chatScript
      ? await this.chatScript(input, turn)
      : { text: `[mock-llm] ${(lastUser?.role === 'user' ? lastUser.content : '').slice(0, 80)}` };

    const toolCalls = (reply.toolCalls ?? []).map((call, index) => ({
      id: call.id ?? `mock_call_${turn}_${index}`,
      name: call.name,
      input: call.input,
    }));
    const inputTokens = reply.inputTokens ?? 0;
    const outputTokens = reply.outputTokens ?? 0;
    return {
      data: {
        message: {
          role: 'assistant',
          content: reply.text ?? '',
          ...(toolCalls.length > 0 && { toolCalls }),
        },
        stopReason: reply.stopReason ?? (toolCalls.length > 0 ? 'tool_calls' : 'end'),
        inputTokens,
        outputTokens,
        model: 'mock-llm-small',
      },
      telemetry: {
        ...fakeTelemetry('mock-llm-small', 'tokens'),
        costUSD: reply.costUSD ?? 0,
        inputUnits: inputTokens,
        outputUnits: outputTokens,
      },
    };
  }

  capabilities(): ProviderCapabilities {
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: ['mock-llm-small', 'mock-llm-large'],
      maxConcurrent: 8,
      notes: 'Returns canned responses; no external calls.',
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }

  async generateText(input: LLMTextInput): Promise<ProviderResult<LLMTextOutput>> {
    return {
      data: {
        content: `[mock-llm] ${input.prompt.slice(0, 80)}`,
        finishReason: 'stop',
        inputTokens: input.prompt.length,
        outputTokens: 32,
        model: 'mock-llm-small',
      },
      telemetry: fakeTelemetry('mock-llm-small', 'tokens'),
    };
  }

  async generateStructured<T>(
    input: LLMStructuredInput<T>,
  ): Promise<ProviderResult<LLMStructuredOutput<T>>> {
    // Return a canned JSON stub that satisfies the caller's Zod schema.
    // Keyed on schemaName so the mock can keep tests green as new
    // structured prompts are added; falls back to `{}` for unknown
    // schemas (callers whose tests don't read the result).
    const stubs: Record<string, string> = {
      ScriptStructure: JSON.stringify({
        hook: '[mock] Hook line.',
        beats: ['[mock] Beat one.', '[mock] Beat two.', '[mock] Beat three.'],
        cta: '[mock] Call to action.',
        imagePrompt: '[mock] a desk by a window in morning light',
      }),
      LongFormScript: JSON.stringify({
        hook: '[mock] Long-form opener.',
        beats: [
          '[mock] First narrative beat.',
          '[mock] Second narrative beat.',
          '[mock] Third narrative beat.',
          '[mock] Fourth narrative beat.',
        ],
        cta: '[mock] Long-form closing line.',
        shots: [
          { order: 0, imagePrompt: '[mock] wide establishing shot, golden hour', durationSec: 6 },
          { order: 1, imagePrompt: '[mock] medium shot, environment detail', durationSec: 8 },
          { order: 2, imagePrompt: '[mock] close-up texture, dramatic light', durationSec: 8 },
          { order: 3, imagePrompt: '[mock] wide reveal, sweeping camera', durationSec: 8 },
        ],
        musicMood: 'mock calm acoustic',
      }),
      IdeaList: JSON.stringify({
        items: [{ title: '[mock] Idea title', summary: '[mock] Idea summary', themes: ['mock'] }],
      }),
    };
    const raw = this.structuredAnswers.get(input.schemaName) ?? stubs[input.schemaName] ?? '{}';
    return {
      data: {
        data: input.parse(raw),
        inputTokens: input.prompt.length,
        outputTokens: 16,
        model: 'mock-llm-large',
      },
      telemetry: fakeTelemetry('mock-llm-large', 'tokens'),
    };
  }

  async classify(input: LLMClassifyInput): Promise<ProviderResult<LLMClassifyOutput>> {
    const label = input.labels[0] ?? 'unknown';
    return {
      data: { label, confidence: 0.5, model: 'mock-llm-small' },
      telemetry: fakeTelemetry('mock-llm-small', 'tokens'),
    };
  }
}
