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
import { MOCK_VENDOR, fakeTelemetry } from './_helpers.js';

export class MockLLMProvider implements LLMProvider {
  readonly capability = 'llm' as const;
  readonly vendor = MOCK_VENDOR;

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
        items: [
          { title: '[mock] Idea title', summary: '[mock] Idea summary', themes: ['mock'] },
        ],
      }),
    };
    const raw = stubs[input.schemaName] ?? '{}';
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
