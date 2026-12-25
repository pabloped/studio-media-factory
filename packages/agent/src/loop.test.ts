import { defineTool, type AgentTool } from '@aivg/agent-tools';
import type {
  LLMChatInput,
  LLMChatMessage,
  LLMChatOutput,
  LLMToolCall,
  ProviderResult,
} from '@aivg/providers';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runAgentLoop, type AgentLoopInput, type TraceEntry } from './loop.js';

type ChatInput = Omit<LLMChatInput, 'context'>;

interface Reply {
  text?: string;
  calls?: Array<{ name: string; input: Record<string, unknown> }>;
  stopReason?: LLMChatOutput['stopReason'];
  costUSD?: number;
}

/** A model that answers what the test scripted, turn by turn. */
function scripted(replies: Array<Reply | Error | ((input: ChatInput) => Reply)>) {
  const seen: ChatInput[] = [];
  let turn = 0;
  const chat = async (input: ChatInput): Promise<ProviderResult<LLMChatOutput>> => {
    seen.push(input);
    const next = replies[Math.min(turn, replies.length - 1)]!;
    turn += 1;
    if (next instanceof Error) throw next;
    const reply = typeof next === 'function' ? next(input) : next;
    const toolCalls: LLMToolCall[] = (reply.calls ?? []).map((call, index) => ({
      id: `call_${turn}_${index}`,
      ...call,
    }));
    return {
      data: {
        message: {
          role: 'assistant',
          content: reply.text ?? '',
          ...(toolCalls.length > 0 && { toolCalls }),
          providerState: { vendor: 'scripted', raw: { turn } },
        },
        stopReason: reply.stopReason ?? (toolCalls.length > 0 ? 'tool_calls' : 'end'),
        inputTokens: 100,
        outputTokens: 10,
        model: 'scripted-1',
      },
      telemetry: {
        vendor: 'scripted',
        model: 'scripted-1',
        latencyMs: 1,
        costUSD: reply.costUSD ?? 0,
        inputUnits: 100,
        outputUnits: 10,
        unitType: 'tokens',
      },
    };
  };
  return { chat, seen };
}

const ran: string[] = [];
const tools: AgentTool[] = [
  defineTool({
    name: 'add',
    title: 'Add',
    description: 'Adds two numbers.',
    level: 'create',
    readOnly: true,
    input: { a: z.number(), b: z.number() },
    run: async ({ a, b }) => {
      ran.push(`add(${a},${b})`);
      return { sum: a + b };
    },
  }),
  defineTool({
    name: 'explode',
    title: 'Explode',
    description: 'Always fails.',
    level: 'create',
    readOnly: false,
    input: {},
    run: async () => {
      throw new Error('kaboom');
    },
  }),
];

const LIMITS = { maxSteps: 10, maxCostUSD: 1, maxDurationSec: 600 };

function run(chat: AgentLoopInput['chat'], extra: Partial<AgentLoopInput> = {}) {
  const trace: TraceEntry[] = [];
  const promise = runAgentLoop({
    goal: 'Add 2 and 3.',
    tools,
    limits: LIMITS,
    chat,
    onStep: (entry) => {
      trace.push(entry);
    },
    ...extra,
  });
  return { promise, trace };
}

describe('runAgentLoop: finishing', () => {
  it('ends when the model answers without calling a tool', async () => {
    const { chat, seen } = scripted([{ text: 'It is 5.' }]);
    const { promise, trace } = run(chat, { systemPrompt: 'You add numbers.' });
    const result = await promise;

    expect(result).toMatchObject({
      status: 'succeeded',
      result: 'It is 5.',
      steps: 1,
      vendor: 'scripted',
      model: 'scripted-1',
      inputTokens: 100,
      outputTokens: 10,
    });
    expect(seen[0]).toMatchObject({
      systemPrompt: 'You add numbers.',
      messages: [{ role: 'user', content: 'Add 2 and 3.' }],
    });
    expect(seen[0]!.tools!.map((t) => t.name)).toEqual(['add', 'explode']);
    expect(seen[0]!.tools![0]!.inputSchema).toMatchObject({ type: 'object', required: ['a', 'b'] });
    expect(trace).toHaveLength(1);
    expect(trace[0]).toMatchObject({ type: 'model', text: 'It is 5.', stopReason: 'end' });
  });

  it('runs the tools the model asks for and gives it the results', async () => {
    ran.length = 0;
    const { chat, seen } = scripted([
      { text: 'Adding.', calls: [{ name: 'add', input: { a: 2, b: 3 } }] },
      { text: 'It is 5.' },
    ]);
    const { promise, trace } = run(chat);
    const result = await promise;

    expect(result).toMatchObject({ status: 'succeeded', result: 'It is 5.', steps: 2 });
    expect(ran).toEqual(['add(2,3)']);
    // The second request holds everything, in order, with the turn of the
    // model exactly as the provider returned it.
    const second: LLMChatMessage[] = seen[1]!.messages;
    expect(second).toHaveLength(3);
    expect(second[1]).toMatchObject({
      role: 'assistant',
      content: 'Adding.',
      providerState: { vendor: 'scripted', raw: { turn: 1 } },
    });
    expect(second[2]).toEqual({
      role: 'tool',
      results: [{ toolCallId: 'call_1_0', toolName: 'add', content: '{"sum":5}' }],
    });
    expect(trace.map((entry) => entry.type)).toEqual(['model', 'tool', 'model']);
    expect(trace[1]).toMatchObject({
      type: 'tool',
      toolName: 'add',
      input: { a: 2, b: 3 },
      output: '{"sum":5}',
      isError: false,
    });
  });

  it('sends the results of several calls of one turn together, in order', async () => {
    const { chat, seen } = scripted([
      {
        calls: [
          { name: 'add', input: { a: 1, b: 1 } },
          { name: 'add', input: { a: 2, b: 2 } },
          { name: 'add', input: { a: 3, b: 3 } },
        ],
      },
      { text: 'Done.' },
    ]);
    await run(chat).promise;
    const toolMessage = seen[1]!.messages[2]!;
    expect(toolMessage).toMatchObject({ role: 'tool' });
    expect(
      (toolMessage as { results: Array<{ content: string }> }).results.map((r) => r.content),
    ).toEqual(['{"sum":2}', '{"sum":4}', '{"sum":6}']);
  });

  it('never changes what it already sent: each request starts with the one before', async () => {
    const { chat, seen } = scripted([
      { calls: [{ name: 'add', input: { a: 1, b: 1 } }] },
      { calls: [{ name: 'add', input: { a: 2, b: 2 } }] },
      { text: 'Done.' },
    ]);
    await run(chat).promise;
    for (let i = 1; i < seen.length; i += 1) {
      const before = seen[i - 1]!.messages;
      expect(seen[i]!.messages.slice(0, before.length)).toEqual(before);
    }
  });
});

describe('runAgentLoop: when a tool call goes wrong', () => {
  it('tells the model which tools exist when it asks for one that does not', async () => {
    const { chat, seen } = scripted([
      { calls: [{ name: 'publish_everything', input: {} }] },
      { text: 'I cannot do that.' },
    ]);
    const { promise, trace } = run(chat);
    expect((await promise).status).toBe('succeeded');
    expect(seen[1]!.messages[2]).toMatchObject({
      results: [
        {
          toolName: 'publish_everything',
          isError: true,
          content: 'There is no tool named "publish_everything". The tools are: add, explode.',
        },
      ],
    });
    expect(trace[1]).toMatchObject({ type: 'tool', isError: true });
  });

  it('returns a wrong input to the model as an error, and lets it try again', async () => {
    ran.length = 0;
    const { chat, seen } = scripted([
      { calls: [{ name: 'add', input: { a: 'two', b: 3 } }] },
      { calls: [{ name: 'add', input: { a: 2, b: 3 } }] },
      { text: 'It is 5.' },
    ]);
    const result = await run(chat).promise;
    expect(result).toMatchObject({ status: 'succeeded', steps: 3 });
    expect(ran).toEqual(['add(2,3)']);
    const toolMessage = seen[1]!.messages[2]!;
    const firstResult = toolMessage.role === 'tool' ? toolMessage.results[0]! : undefined;
    expect(firstResult).toMatchObject({ isError: true });
    expect(firstResult?.content).toContain('Invalid input for add');
  });

  it('returns the failure of a tool to the model, and goes on', async () => {
    const { chat, seen } = scripted([
      { calls: [{ name: 'explode', input: {} }] },
      { text: 'It failed.' },
    ]);
    const result = await run(chat).promise;
    expect(result.status).toBe('succeeded');
    expect(seen[1]!.messages[2]).toMatchObject({
      results: [{ isError: true, content: 'The tool failed: kaboom' }],
    });
  });

  it('runs no tool from a turn that stopped for another reason', async () => {
    ran.length = 0;
    const { chat } = scripted([
      { text: 'Cut', calls: [{ name: 'add', input: { a: 1, b: 1 } }], stopReason: 'max_tokens' },
    ]);
    const { promise, trace } = run(chat);
    const result = await promise;
    expect(result).toMatchObject({ status: 'failed', steps: 1 });
    expect(result.stopDetail).toContain('cut off');
    expect(ran).toEqual([]);
    expect(trace[0]).toMatchObject({ type: 'model', toolCalls: [] });
  });
});

describe('runAgentLoop: the ways a run ends early', () => {
  it('stops at the step limit', async () => {
    const { chat, seen } = scripted([{ calls: [{ name: 'add', input: { a: 1, b: 1 } }] }]);
    const result = await run(chat, { limits: { ...LIMITS, maxSteps: 3 } }).promise;
    expect(result).toMatchObject({ status: 'stopped_steps', steps: 3 });
    expect(result.stopDetail).toContain('limit of 3 steps');
    expect(seen).toHaveLength(3);
  });

  it('stops when the model calls have cost as much as the limit allows', async () => {
    const { chat, seen } = scripted([
      { calls: [{ name: 'add', input: { a: 1, b: 1 } }], costUSD: 0.04 },
    ]);
    const result = await run(chat, { limits: { ...LIMITS, maxCostUSD: 0.1 } }).promise;
    expect(result.status).toBe('stopped_cost');
    // 0.04, 0.08, 0.12: the third call passes the limit and is the last one.
    expect(seen).toHaveLength(3);
    expect(result.costUSD).toBeCloseTo(0.12, 10);
    expect(result.stopDetail).toContain('$0.10');
  });

  it('never calls a model when the spending limit is zero', async () => {
    const { chat, seen } = scripted([{ text: 'hi' }]);
    const result = await run(chat, { limits: { ...LIMITS, maxCostUSD: 0 } }).promise;
    expect(result).toMatchObject({ status: 'stopped_cost', steps: 0 });
    expect(seen).toHaveLength(0);
  });

  it('stops at the time limit', async () => {
    let clock = 1_000_000;
    const { chat } = scripted([
      () => {
        clock += 40_000;
        return { calls: [{ name: 'add', input: { a: 1, b: 1 } }] };
      },
    ]);
    const result = await run(chat, {
      limits: { ...LIMITS, maxDurationSec: 100 },
      now: () => clock,
    }).promise;
    expect(result.status).toBe('stopped_time');
    expect(result.steps).toBe(3);
    expect(result.stopDetail).toContain('100 seconds');
  });

  it('stops when it is cancelled, and still answers every pending call', async () => {
    ran.length = 0;
    const controller = new AbortController();
    const { chat } = scripted([
      () => {
        controller.abort();
        return {
          calls: [
            { name: 'add', input: { a: 1, b: 1 } },
            { name: 'add', input: { a: 2, b: 2 } },
          ],
        };
      },
    ]);
    const { promise, trace } = run(chat, { signal: controller.signal });
    const result = await promise;
    expect(result).toMatchObject({ status: 'cancelled', steps: 1 });
    expect(ran).toEqual([]);
    const toolSteps = trace.filter((entry) => entry.type === 'tool');
    expect(toolSteps).toHaveLength(2);
    expect(toolSteps.every((entry) => entry.type === 'tool' && entry.isError)).toBe(true);
  });

  it('does not start when it is already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const { chat, seen } = scripted([{ text: 'hi' }]);
    const result = await run(chat, { signal: controller.signal }).promise;
    expect(result).toMatchObject({ status: 'cancelled', steps: 0 });
    expect(seen).toHaveLength(0);
  });

  it('fails when the model cannot be reached, keeping what it had', async () => {
    const { chat } = scripted([
      { text: 'Adding.', calls: [{ name: 'add', input: { a: 2, b: 3 } }], costUSD: 0.01 },
      new Error('connection reset'),
    ]);
    const result = await run(chat).promise;
    expect(result).toMatchObject({ status: 'failed', steps: 1, result: 'Adding.' });
    expect(result.costUSD).toBeCloseTo(0.01, 10);
    expect(result.stopDetail).toContain('connection reset');
  });

  it('reports a refusal', async () => {
    const { chat } = scripted([{ text: '', stopReason: 'refusal' }]);
    expect((await run(chat).promise).status).toBe('refused');
  });

  it('fails when the model stops with nothing to do', async () => {
    const { chat } = scripted([{ text: '', stopReason: 'tool_calls' }]);
    const result = await run(chat).promise;
    expect(result.status).toBe('failed');
    expect(result.stopDetail).toContain('without an answer');
  });
});

describe('runAgentLoop: the totals', () => {
  it('adds up the tokens and the cost of every model call', async () => {
    const { chat } = scripted([
      { calls: [{ name: 'add', input: { a: 1, b: 1 } }], costUSD: 0.001 },
      { calls: [{ name: 'add', input: { a: 2, b: 2 } }], costUSD: 0.002 },
      { text: 'Done.', costUSD: 0.003 },
    ]);
    const totalsSeen: number[] = [];
    const result = await runAgentLoop({
      goal: 'go',
      tools,
      limits: LIMITS,
      chat,
      onStep: (_entry, totals) => {
        totalsSeen.push(totals.steps);
      },
    });
    expect(result).toMatchObject({ steps: 3, inputTokens: 300, outputTokens: 30 });
    expect(result.costUSD).toBeCloseTo(0.006, 10);
    expect(totalsSeen).toEqual([1, 1, 2, 2, 3]);
  });
});
