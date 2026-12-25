import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  AuthExpiredError,
  ContentRefusedError,
  FatalError,
  RateLimitedError,
  TransientError,
  ValidationError,
  type Logger,
} from '@aivg/core';
import type { LLMChatMessage } from '../capabilities/llm.js';
import {
  AnthropicLLMProvider,
  DEFAULT_ANTHROPIC_MODEL,
  estimateCostUSD,
  MODEL_PRICES,
  type AnthropicClient,
} from './anthropic-llm.js';

// No request leaves the machine: the SDK client is replaced by a stand-in
// that records what it is asked and returns a message in the API's shape.
const context = { tenantId: 't_test' };

function message(overrides: Partial<Anthropic.Message>): Anthropic.Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: [{ type: 'text', text: 'Hello.', citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 20,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    ...overrides,
  } as Anthropic.Message;
}

function providerWith(
  reply: Anthropic.Message | Error,
  options: ConstructorParameters<typeof AnthropicLLMProvider>[0] = {},
) {
  const create = vi.fn(async (_params: unknown): Promise<Anthropic.Message> => {
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const client = {
    messages: { create },
    models: { retrieve: vi.fn(async () => ({ id: 'claude-haiku-5-5' })) },
  } as unknown as AnthropicClient;
  return { llm: new AnthropicLLMProvider({ ...options, client }), create };
}

const TOOLS = [
  {
    name: 'get_persona',
    description: 'Show one persona.',
    inputSchema: {
      type: 'object',
      properties: { handle: { type: 'string' } },
      required: ['handle'],
    },
  },
];

const toolUseReply = message({
  stop_reason: 'tool_use',
  content: [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text: 'Checking.', citations: null },
    { type: 'tool_use', id: 'toolu_1', name: 'get_persona', input: { handle: 'mara' } },
  ] as Anthropic.ContentBlock[],
});

describe('AnthropicLLMProvider.chat', () => {
  it('uses the current Haiku by default', () => {
    expect(DEFAULT_ANTHROPIC_MODEL).toBe('claude-haiku-5-5');
    expect(providerWith(message({})).llm.capabilities().models).toEqual(['claude-haiku-5-5']);
  });

  it('sends the request in the shape of the Messages API', async () => {
    const { llm, create } = providerWith(toolUseReply);
    await llm.chat({
      systemPrompt: 'You make videos.',
      messages: [{ role: 'user', content: 'Does mara have a voice?' }],
      tools: TOOLS,
      context,
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 16_000,
      cache_control: { type: 'ephemeral' },
      system: 'You make videos.',
      tools: [
        {
          name: 'get_persona',
          description: 'Show one persona.',
          input_schema: TOOLS[0]!.inputSchema,
        },
      ],
      messages: [{ role: 'user', content: 'Does mara have a voice?' }],
    });
  });

  it('never sends sampling settings or a thinking budget, which the current models reject', async () => {
    const { llm, create } = providerWith(message({}));
    await llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    const sent = create.mock.calls[0]![0] as Record<string, unknown>;
    for (const field of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) {
      expect(sent, field).not.toHaveProperty(field);
    }
    expect(sent).not.toHaveProperty('tools');
    expect(sent).not.toHaveProperty('output_config');
  });

  it('sets the effort only when it is configured', async () => {
    const { llm, create } = providerWith(message({}), { effort: 'low' });
    await llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    expect(create.mock.calls[0]![0]).toMatchObject({ output_config: { effort: 'low' } });
  });

  it('uses the model, the token limit and the configured default in that order', async () => {
    const { llm, create } = providerWith(message({}), {
      defaultModel: 'claude-sonnet-5-6',
      maxTokens: 4_000,
    });
    await llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    expect(create.mock.calls[0]![0]).toMatchObject({
      model: 'claude-sonnet-5-6',
      max_tokens: 4_000,
    });
    await llm.chat({
      messages: [{ role: 'user', content: 'hi' }],
      modelHint: 'claude-opus-5-6',
      maxTokens: 500,
      context,
    });
    expect(create.mock.calls[1]![0]).toMatchObject({ model: 'claude-opus-5-6', max_tokens: 500 });
  });

  it('returns the tool calls, the text and the whole turn for the next request', async () => {
    const { llm } = providerWith(toolUseReply);
    const { data } = await llm.chat({
      messages: [{ role: 'user', content: 'Does mara have a voice?' }],
      tools: TOOLS,
      context,
    });
    expect(data.stopReason).toBe('tool_calls');
    expect(data.message.content).toBe('Checking.');
    expect(data.message.toolCalls).toEqual([
      { id: 'toolu_1', name: 'get_persona', input: { handle: 'mara' } },
    ]);
    expect(data.message.providerState).toEqual({ vendor: 'anthropic', raw: toolUseReply.content });
  });

  it('sends its own turn back unchanged and all the results in one user message', async () => {
    const { llm, create } = providerWith(message({}));
    const history: LLMChatMessage[] = [
      { role: 'user', content: 'Compare mara and pepe.' },
      {
        role: 'assistant',
        content: 'Checking.',
        toolCalls: [
          { id: 'toolu_1', name: 'get_persona', input: { handle: 'mara' } },
          { id: 'toolu_2', name: 'get_persona', input: { handle: 'pepe' } },
        ],
        providerState: { vendor: 'anthropic', raw: toolUseReply.content },
      },
      {
        role: 'tool',
        results: [
          { toolCallId: 'toolu_1', toolName: 'get_persona', content: '{"voice":true}' },
          {
            toolCallId: 'toolu_2',
            toolName: 'get_persona',
            content: 'There is no persona with the handle "pepe".',
            isError: true,
          },
        ],
      },
    ];
    await llm.chat({ messages: history, tools: TOOLS, context });

    expect((create.mock.calls[0]![0] as { messages: unknown }).messages).toEqual([
      { role: 'user', content: 'Compare mara and pepe.' },
      { role: 'assistant', content: toolUseReply.content },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: '{"voice":true}' },
          {
            type: 'tool_result',
            tool_use_id: 'toolu_2',
            content: 'There is no persona with the handle "pepe".',
            is_error: true,
          },
        ],
      },
    ]);
  });

  it('rebuilds a turn that another provider produced', async () => {
    const { llm, create } = providerWith(message({}));
    await llm.chat({
      messages: [
        { role: 'user', content: 'go' },
        {
          role: 'assistant',
          content: 'Checking.',
          toolCalls: [{ id: 'tc_1', name: 'get_persona', input: { handle: 'mara' } }],
          providerState: { vendor: 'local-ollama', raw: { role: 'assistant' } },
        },
        { role: 'tool', results: [{ toolCallId: 'tc_1', toolName: 'get_persona', content: 'ok' }] },
      ],
      context,
    });
    expect((create.mock.calls[0]![0] as { messages: unknown[] }).messages[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'text', text: 'Checking.' },
        { type: 'tool_use', id: 'tc_1', name: 'get_persona', input: { handle: 'mara' } },
      ],
    });
  });

  it.each([
    ['end_turn', 'end'],
    ['stop_sequence', 'end'],
    ['max_tokens', 'max_tokens'],
    ['refusal', 'refusal'],
    ['pause_turn', 'error'],
  ] as const)('maps the stop reason %s to %s', async (stop_reason, expected) => {
    const { llm } = providerWith(message({ stop_reason }));
    const { data } = await llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    expect(data.stopReason).toBe(expected);
  });

  it('runs no tool call from a turn that stopped for another reason', async () => {
    const { llm } = providerWith(message({ ...toolUseReply, stop_reason: 'max_tokens' }));
    const { data } = await llm.chat({
      messages: [{ role: 'user', content: 'go' }],
      tools: TOOLS,
      context,
    });
    expect(data.stopReason).toBe('max_tokens');
    expect(data.message).not.toHaveProperty('toolCalls');
  });
});

describe('AnthropicLLMProvider: cost', () => {
  const usage = (overrides: Partial<Parameters<typeof estimateCostUSD>[0]> = {}) => ({
    inputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    promptTokens: 0,
    outputTokens: 0,
    ...overrides,
  });

  it('prices input and output tokens per million', () => {
    const cost = estimateCostUSD(
      usage({ inputTokens: 1_000_000, promptTokens: 1_000_000, outputTokens: 1_000_000 }),
      { input: 2, output: 10 },
    );
    expect(cost).toBeCloseTo(12, 10);
  });

  it('charges more for writing to the cache and less for reading from it', () => {
    const price = { input: 2, output: 10 };
    expect(
      estimateCostUSD(usage({ cacheWriteTokens: 1_000_000, promptTokens: 1_000_000 }), price),
    ).toBeCloseTo(2.5, 10);
    expect(
      estimateCostUSD(usage({ cacheReadTokens: 1_000_000, promptTokens: 1_000_000 }), price),
    ).toBeCloseTo(0.2, 10);
    expect(
      estimateCostUSD(usage({ cacheReadTokens: 1_000_000, promptTokens: 1_000_000 }), {
        ...price,
        cacheRead: 0.1,
      }),
    ).toBeCloseTo(0.1, 10);
  });

  it('uses the long-prompt price of Haiku above 100K prompt tokens', () => {
    const haiku = MODEL_PRICES['claude-haiku-5-5']!;
    const short = estimateCostUSD(
      usage({ inputTokens: 100_000, promptTokens: 100_000, outputTokens: 1_000 }),
      haiku,
    );
    expect(short).toBeCloseTo(0.01 + 0.0005, 10);
    const long = estimateCostUSD(
      usage({ inputTokens: 100_001, promptTokens: 100_001, outputTokens: 1_000 }),
      haiku,
    );
    expect(long).toBeCloseTo((100_001 * 0.5 + 1_000 * 2.5) / 1_000_000, 10);
  });

  it('reports the cost and the tokens of a call, counting cached tokens as prompt', async () => {
    const { llm } = providerWith(
      message({
        usage: {
          input_tokens: 1_000,
          output_tokens: 500,
          cache_creation_input_tokens: 2_000,
          cache_read_input_tokens: 10_000,
        } as Anthropic.Usage,
      }),
    );
    const { data, telemetry } = await llm.chat({
      messages: [{ role: 'user', content: 'hi' }],
      context,
    });
    expect(data).toMatchObject({ inputTokens: 13_000, outputTokens: 500 });
    // 1000 × 0.10 + 2000 × 0.125 + 10000 × 0.01 + 500 × 0.50, per million.
    expect(telemetry.costUSD).toBeCloseTo((100 + 250 + 100 + 250) / 1_000_000, 12);
    expect(telemetry).toMatchObject({
      vendor: 'anthropic',
      model: 'claude-haiku-5-5',
      inputUnits: 13_000,
      outputUnits: 500,
      unitType: 'tokens',
    });
  });

  it('lets the configuration replace the price of the default model', async () => {
    const { llm } = providerWith(message({}), { price: { input: 1_000, output: 0 } });
    const { telemetry } = await llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    expect(telemetry.costUSD).toBeCloseTo(0.1, 10);
  });

  it('counts a model it has no price for at the highest known price, and warns once', async () => {
    const warn = vi.fn();
    const { llm } = providerWith(message({ model: 'claude-future-9' }), {
      logger: { warn } as unknown as Logger,
    });
    const first = await llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    await llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    const highest = Math.max(...Object.values(MODEL_PRICES).map((p) => p.input));
    expect(first.telemetry.costUSD).toBeCloseTo((100 * highest + 20 * 40) / 1_000_000, 10);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('AnthropicLLMProvider: errors', () => {
  const headers = new Headers();
  const apiError = (status: number): Error =>
    Anthropic.APIError.generate(status, { type: 'error', error: { message: 'x' } }, 'x', headers);

  it.each([
    [401, AuthExpiredError],
    [403, AuthExpiredError],
    [429, RateLimitedError],
    [400, ValidationError],
    [404, ValidationError],
    [422, ValidationError],
    [500, TransientError],
    [529, TransientError],
    [409, FatalError],
  ] as const)('turns HTTP %i into the matching error of the app', async (status, expected) => {
    const { llm } = providerWith(apiError(status));
    await expect(
      llm.chat({ messages: [{ role: 'user', content: 'hi' }], context }),
    ).rejects.toBeInstanceOf(expected);
  });

  it('treats a network failure as temporary, so the router retries it', async () => {
    const { llm } = providerWith(new Anthropic.APIConnectionError({ message: 'socket hang up' }));
    const call = llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    await expect(call).rejects.toBeInstanceOf(TransientError);
    await expect(call).rejects.toMatchObject({ retryable: true });
  });

  it('says how to sign in when there are no credentials', async () => {
    const { llm } = providerWith(new Anthropic.AnthropicError('Could not resolve authentication.'));
    const call = llm.chat({ messages: [{ role: 'user', content: 'hi' }], context });
    await expect(call).rejects.toBeInstanceOf(AuthExpiredError);
    await expect(call).rejects.toThrow(/ant auth login/);
  });

  it('does not retry a refused key or a bad request', async () => {
    for (const status of [401, 400]) {
      const { llm } = providerWith(apiError(status));
      await expect(
        llm.chat({ messages: [{ role: 'user', content: 'hi' }], context }),
      ).rejects.toMatchObject({ retryable: false });
    }
  });
});

describe('AnthropicLLMProvider: text, JSON and labels', () => {
  it('generates text and maps how it ended', async () => {
    const { llm, create } = providerWith(message({}));
    const { data } = await llm.generateText({
      systemPrompt: 'Be brief.',
      prompt: 'Say hello',
      temperature: 0.9,
      context,
    });
    expect(data).toMatchObject({ content: 'Hello.', finishReason: 'stop', inputTokens: 100 });
    expect(create.mock.calls[0]![0]).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 16_000,
      system: 'Be brief.',
      messages: [{ role: 'user', content: 'Say hello' }],
    });
  });

  it('reports a refusal as refused content', async () => {
    const { llm } = providerWith(message({ stop_reason: 'refusal', content: [] }));
    const { data } = await llm.generateText({ prompt: 'x', context });
    expect(data.finishReason).toBe('content_refused');
  });

  it('asks for JSON only and hands the text to the parser of the caller', async () => {
    const { llm, create } = providerWith(
      message({ content: [{ type: 'text', text: '{"hook":"Hi"}', citations: null }] }),
    );
    const { data } = await llm.generateStructured({
      systemPrompt: 'You write scripts.',
      prompt: 'Write one.',
      schemaName: 'ScriptStructure',
      schema: {},
      parse: (raw) => JSON.parse(raw) as { hook: string },
      context,
    });
    expect(data.data).toEqual({ hook: 'Hi' });
    const sent = create.mock.calls[0]![0] as { system: string };
    expect(sent.system).toContain('You write scripts.');
    expect(sent.system).toContain('one JSON object and nothing else');
  });

  it('fails a structured request the model declined', async () => {
    const { llm } = providerWith(message({ stop_reason: 'refusal', content: [] }));
    await expect(
      llm.generateStructured({
        prompt: 'x',
        schemaName: 'S',
        schema: {},
        parse: (raw) => raw,
        context,
      }),
    ).rejects.toBeInstanceOf(ContentRefusedError);
  });

  it.each([
    ['safe', 'safe', 0.9],
    ['  Unsafe\n', 'unsafe', 0.9],
    ['I think it is unsafe.', 'unsafe', 0.5],
    ['no idea', 'unknown', 0.5],
  ])('classifies the answer %j as %s', async (text, label, confidence) => {
    const { llm } = providerWith(message({ content: [{ type: 'text', text, citations: null }] }));
    const { data } = await llm.classify({
      prompt: 'Is it safe?',
      labels: ['safe', 'unsafe'],
      context,
    });
    expect(data).toMatchObject({ label, confidence });
  });

  it('reports whether the model can be reached', async () => {
    const healthy = providerWith(message({})).llm;
    expect((await healthy.healthCheck()).healthy).toBe(true);

    const client = {
      messages: { create: vi.fn() },
      models: {
        retrieve: vi.fn(async () => {
          throw new Error('no route');
        }),
      },
    } as unknown as AnthropicClient;
    const down = await new AnthropicLLMProvider({ client }).healthCheck();
    expect(down).toMatchObject({ healthy: false, detail: 'no route' });
  });
});
