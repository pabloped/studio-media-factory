import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TransientError, ValidationError } from '@aivg/core';
import type { LLMChatMessage } from '../capabilities/llm.js';
import { LocalOllamaProvider } from './ollama-llm.js';

// A stand-in for Ollama: it records each request and answers what the test
// queued. The shapes are the ones the Ollama API documents for /api/chat.
interface Recorded {
  path: string;
  body: Record<string, unknown>;
}

const context = { tenantId: 't_test' };
const TOOLS = [
  {
    name: 'get_weather',
    description: 'Get the weather in a city.',
    inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
  },
];

describe('LocalOllamaProvider.chat', () => {
  let server: Server;
  let baseUrl: string;
  let requests: Recorded[];
  let replies: Array<{ status: number; body: unknown }>;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk: Buffer) => (raw += chunk.toString()));
      req.on('end', () => {
        requests.push({ path: req.url ?? '', body: JSON.parse(raw) as Record<string, unknown> });
        const reply = replies.shift() ?? { status: 500, body: { error: 'no reply queued' } };
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((done) => server.close(done));
  });

  beforeEach(() => {
    requests = [];
    replies = [];
  });

  const provider = (): LocalOllamaProvider =>
    new LocalOllamaProvider({ baseUrl, defaultModel: 'llama3.2:3b', timeoutMs: 5_000 });

  const toolCallReply = {
    model: 'llama3.2:3b',
    message: {
      role: 'assistant',
      content: '',
      tool_calls: [{ function: { name: 'get_weather', arguments: { city: 'Tokyo' } } }],
    },
    done: true,
    done_reason: 'stop',
    prompt_eval_count: 169,
    eval_count: 18,
  };

  it('sends the system prompt, the messages and the tools in the documented shape', async () => {
    replies.push({ status: 200, body: toolCallReply });
    await provider().chat({
      systemPrompt: 'You answer about the weather.',
      messages: [{ role: 'user', content: 'Weather in Tokyo?' }],
      tools: TOOLS,
      maxTokens: 500,
      context,
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]!.path).toBe('/api/chat');
    expect(requests[0]!.body).toEqual({
      model: 'llama3.2:3b',
      messages: [
        { role: 'system', content: 'You answer about the weather.' },
        { role: 'user', content: 'Weather in Tokyo?' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_weather',
            description: 'Get the weather in a city.',
            parameters: TOOLS[0]!.inputSchema,
          },
        },
      ],
      stream: false,
      options: { temperature: 0.2, num_predict: 500 },
    });
  });

  it('returns the tool calls of the model, each with an id', async () => {
    replies.push({ status: 200, body: toolCallReply });
    const { data, telemetry } = await provider().chat({
      messages: [{ role: 'user', content: 'Weather in Tokyo?' }],
      tools: TOOLS,
      context,
    });

    expect(data.stopReason).toBe('tool_calls');
    expect(data.message.toolCalls).toHaveLength(1);
    expect(data.message.toolCalls![0]).toMatchObject({
      name: 'get_weather',
      input: { city: 'Tokyo' },
    });
    expect(data.message.toolCalls![0]!.id).toMatch(/^tc_/);
    expect(data).toMatchObject({ inputTokens: 169, outputTokens: 18, model: 'llama3.2:3b' });
    expect(telemetry).toMatchObject({
      vendor: 'local-ollama',
      costUSD: 0,
      inputUnits: 169,
      outputUnits: 18,
      unitType: 'tokens',
    });
  });

  it('keeps the id Ollama gives a call', async () => {
    replies.push({
      status: 200,
      body: {
        ...toolCallReply,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_r7oa5c3a',
              function: { index: 0, name: 'get_weather', arguments: { city: 'Rome' } },
            },
          ],
        },
      },
    });
    const { data } = await provider().chat({
      messages: [{ role: 'user', content: 'Rome?' }],
      tools: TOOLS,
      context,
    });
    expect(data.message.toolCalls).toEqual([
      { id: 'call_r7oa5c3a', name: 'get_weather', input: { city: 'Rome' } },
    ]);
  });

  it('gives several calls in one turn different ids', async () => {
    replies.push({
      status: 200,
      body: {
        ...toolCallReply,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            { function: { name: 'get_weather', arguments: { city: 'Tokyo' } } },
            { function: { name: 'get_weather', arguments: { city: 'Lima' } } },
          ],
        },
      },
    });
    const { data } = await provider().chat({
      messages: [{ role: 'user', content: 'Both?' }],
      tools: TOOLS,
      context,
    });
    const ids = data.message.toolCalls!.map((c) => c.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('sends the turn of the model back as it came, and each result as a tool message', async () => {
    replies.push({ status: 200, body: toolCallReply });
    const llm = provider();
    const first = await llm.chat({
      messages: [{ role: 'user', content: 'Weather in Tokyo?' }],
      tools: TOOLS,
      context,
    });
    const call = first.data.message.toolCalls![0]!;

    replies.push({
      status: 200,
      body: {
        model: 'llama3.2:3b',
        message: { role: 'assistant', content: 'It is 11 degrees in Tokyo.' },
        done: true,
        done_reason: 'stop',
      },
    });
    const history: LLMChatMessage[] = [
      { role: 'user', content: 'Weather in Tokyo?' },
      first.data.message,
      {
        role: 'tool',
        results: [{ toolCallId: call.id, toolName: call.name, content: '11 degrees celsius' }],
      },
    ];
    const second = await llm.chat({ messages: history, tools: TOOLS, context });

    expect(requests[1]!.body['messages']).toEqual([
      { role: 'user', content: 'Weather in Tokyo?' },
      toolCallReply.message,
      { role: 'tool', content: '11 degrees celsius', tool_name: 'get_weather' },
    ]);
    expect(second.data.stopReason).toBe('end');
    expect(second.data.message.content).toBe('It is 11 degrees in Tokyo.');
    expect(second.data.message).not.toHaveProperty('toolCalls');
  });

  it('rebuilds a turn that another provider produced', async () => {
    replies.push({
      status: 200,
      body: { ...toolCallReply, message: { role: 'assistant', content: 'ok' } },
    });
    await provider().chat({
      messages: [
        { role: 'user', content: 'Weather?' },
        {
          role: 'assistant',
          content: 'Checking.',
          toolCalls: [{ id: 'x1', name: 'get_weather', input: { city: 'Lima' } }],
          providerState: { vendor: 'someone-else', raw: { blocks: [] } },
        },
        { role: 'tool', results: [{ toolCallId: 'x1', toolName: 'get_weather', content: '20' }] },
      ],
      context,
    });
    expect(requests[0]!.body['messages']).toEqual([
      { role: 'user', content: 'Weather?' },
      {
        role: 'assistant',
        content: 'Checking.',
        tool_calls: [{ function: { name: 'get_weather', arguments: { city: 'Lima' } } }],
      },
      { role: 'tool', content: '20', tool_name: 'get_weather' },
    ]);
    expect(requests[0]!.body).not.toHaveProperty('tools');
  });

  it('reads arguments that a model sent as text, and ignores what is not an object', async () => {
    replies.push({
      status: 200,
      body: {
        ...toolCallReply,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            { function: { name: 'a', arguments: '{"city":"Oslo"}' } },
            { function: { name: 'b', arguments: 'not json' } },
            { function: { name: 'c', arguments: [1, 2] } },
          ],
        },
      },
    });
    const { data } = await provider().chat({
      messages: [{ role: 'user', content: 'go' }],
      tools: TOOLS,
      context,
    });
    expect(data.message.toolCalls!.map((c) => c.input)).toEqual([{ city: 'Oslo' }, {}, {}]);
  });

  it('reports a cut-off answer', async () => {
    replies.push({
      status: 200,
      body: {
        model: 'llama3.2:3b',
        message: { role: 'assistant', content: 'Half an ans' },
        done: true,
        done_reason: 'length',
      },
    });
    const { data } = await provider().chat({
      messages: [{ role: 'user', content: 'go' }],
      context,
    });
    expect(data.stopReason).toBe('max_tokens');
  });

  it('uses the model the call asks for', async () => {
    replies.push({ status: 200, body: { ...toolCallReply, model: 'qwen3' } });
    await provider().chat({
      messages: [{ role: 'user', content: 'go' }],
      modelHint: 'qwen3',
      context,
    });
    expect(requests[0]!.body['model']).toBe('qwen3');
  });

  it('says how to pull a model that is missing', async () => {
    replies.push({ status: 404, body: { error: 'model "nope" not found' } });
    const call = provider().chat({
      messages: [{ role: 'user', content: 'go' }],
      modelHint: 'nope',
      context,
    });
    await expect(call).rejects.toBeInstanceOf(ValidationError);
    await expect(call).rejects.toThrow(/ollama pull nope/);
  });

  it('does not retry a request Ollama refuses, such as tools on a model without them', async () => {
    replies.push({ status: 400, body: { error: 'this model does not support tools' } });
    const call = provider().chat({
      messages: [{ role: 'user', content: 'go' }],
      tools: TOOLS,
      context,
    });
    await expect(call).rejects.toBeInstanceOf(ValidationError);
    await expect(call).rejects.toThrow(/does not support tools/);
  });

  it('treats a server error as temporary', async () => {
    replies.push({ status: 500, body: { error: 'out of memory' } });
    await expect(
      provider().chat({ messages: [{ role: 'user', content: 'go' }], context }),
    ).rejects.toBeInstanceOf(TransientError);
  });

  it('treats an unreachable Ollama as temporary', async () => {
    const down = new LocalOllamaProvider({
      baseUrl: 'http://127.0.0.1:1',
      defaultModel: 'llama3.2:3b',
      timeoutMs: 2_000,
    });
    await expect(
      down.chat({ messages: [{ role: 'user', content: 'go' }], context }),
    ).rejects.toBeInstanceOf(TransientError);
  });

  it('still generates text through /api/generate', async () => {
    replies.push({
      status: 200,
      body: {
        model: 'llama3.2:3b',
        response: 'Hello.',
        done: true,
        prompt_eval_count: 5,
        eval_count: 2,
      },
    });
    const { data } = await provider().generateText({ prompt: 'Say hello', context });
    expect(requests[0]!.path).toBe('/api/generate');
    expect(data).toMatchObject({ content: 'Hello.', finishReason: 'stop', inputTokens: 5 });
  });
});
