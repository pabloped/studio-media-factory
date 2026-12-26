import { describe, expect, it } from 'vitest';
import type { LLMChatInput } from '../capabilities/llm.js';
import { MockLLMProvider } from './mock-llm.js';

const context = { tenantId: 't_test' };

function input(text: string): LLMChatInput {
  return { messages: [{ role: 'user', content: text }], context };
}

describe('MockLLMProvider.chat', () => {
  it('answers with text and calls no tool when it has no script', async () => {
    const llm = new MockLLMProvider();
    const { data, telemetry } = await llm.chat(input('make a video'));
    expect(data.stopReason).toBe('end');
    expect(data.message).toEqual({ role: 'assistant', content: '[mock-llm] make a video' });
    expect(telemetry).toMatchObject({ vendor: 'mock', costUSD: 0, unitType: 'tokens' });
  });

  it('follows a script, turn by turn', async () => {
    const llm = new MockLLMProvider();
    const seen: number[] = [];
    llm.setChatScript((_input, turn) => {
      seen.push(turn);
      return turn === 0
        ? { text: 'Listing.', toolCalls: [{ name: 'list_personas', input: {} }] }
        : { text: 'Done.' };
    });

    const first = await llm.chat(input('go'));
    expect(first.data.stopReason).toBe('tool_calls');
    expect(first.data.message.toolCalls).toEqual([
      { id: 'mock_call_0_0', name: 'list_personas', input: {} },
    ]);

    const second = await llm.chat(input('go'));
    expect(second.data.stopReason).toBe('end');
    expect(second.data.message).not.toHaveProperty('toolCalls');
    expect(seen).toEqual([0, 1]);
  });

  it('gives every call of a turn its own id', async () => {
    const llm = new MockLLMProvider();
    llm.setChatScript(() => ({
      toolCalls: [
        { name: 'a', input: { n: 1 } },
        { name: 'b', input: { n: 2 } },
        { id: 'fixed', name: 'c', input: {} },
      ],
    }));
    const { data } = await llm.chat(input('go'));
    expect(data.message.toolCalls?.map((c) => c.id)).toEqual([
      'mock_call_0_0',
      'mock_call_0_1',
      'fixed',
    ]);
  });

  it('reports the cost and the tokens the script gives', async () => {
    const llm = new MockLLMProvider();
    llm.setChatScript(() => ({ text: 'x', costUSD: 0.25, inputTokens: 100, outputTokens: 20 }));
    const { data, telemetry } = await llm.chat(input('go'));
    expect(data).toMatchObject({ inputTokens: 100, outputTokens: 20 });
    expect(telemetry).toMatchObject({ costUSD: 0.25, inputUnits: 100, outputUnits: 20 });
  });

  it('lets a script stop for another reason', async () => {
    const llm = new MockLLMProvider();
    llm.setChatScript(() => ({ text: '', stopReason: 'refusal' }));
    expect((await llm.chat(input('go'))).data.stopReason).toBe('refusal');
  });

  it('shows the script the whole request', async () => {
    const llm = new MockLLMProvider();
    let received: LLMChatInput | undefined;
    llm.setChatScript((request) => {
      received = request;
      return { text: 'ok' };
    });
    const request: LLMChatInput = {
      systemPrompt: 'You make videos.',
      messages: [{ role: 'user', content: 'go' }],
      tools: [{ name: 't', description: 'd', inputSchema: { type: 'object' } }],
      context,
    };
    await llm.chat(request);
    expect(received).toBe(request);
  });

  it('starts again from turn 0 when the script changes, and forgets a removed one', async () => {
    const llm = new MockLLMProvider();
    llm.setChatScript((_input, turn) => ({ text: `turn ${turn}` }));
    await llm.chat(input('a'));
    await llm.chat(input('b'));
    llm.setChatScript((_input, turn) => ({ text: `again ${turn}` }));
    expect((await llm.chat(input('c'))).data.message.content).toBe('again 0');
    llm.setChatScript(undefined);
    expect((await llm.chat(input('d'))).data.message.content).toBe('[mock-llm] d');
  });
});

describe('MockLLMProvider.generateStructured', () => {
  const ask = (llm: MockLLMProvider) =>
    llm.generateStructured<Record<string, unknown>>({
      schemaName: 'ScriptStructure',
      schema: {},
      prompt: 'write a script',
      parse: (raw) => JSON.parse(raw) as Record<string, unknown>,
      context,
    });

  it('answers a short script with a scene for its image', async () => {
    const { data } = await ask(new MockLLMProvider());
    expect(data.data).toHaveProperty('hook');
    expect(data.data).toHaveProperty('imagePrompt');
  });

  it('answers what a test sets, and the built-in answer again when it is removed', async () => {
    const llm = new MockLLMProvider();
    llm.setStructuredAnswer('ScriptStructure', JSON.stringify({ hook: 'only a hook' }));
    expect((await ask(llm)).data.data).toEqual({ hook: 'only a hook' });

    llm.setStructuredAnswer('ScriptStructure', undefined);
    expect((await ask(llm)).data.data).toHaveProperty('imagePrompt');
  });
});
