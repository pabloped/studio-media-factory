import { FatalError, TransientError, ValidationError, createLogger } from '@aivg/core';
import type {
  CostLedger,
  CostRecord,
  ModelCall,
  ModelCallRepository,
  TenantId,
} from '@aivg/domain';
import {
  CapabilityRegistry,
  type LLMProvider,
  type LLMTextOutput,
  type ProviderResult,
} from '@aivg/providers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetGuard } from './budget-guard.js';
import { CircuitBreakerRegistry } from './circuit-breaker.js';
import { Router } from './router.js';

const TENANT = 't_router' as TenantId;
const logger = createLogger({ service: 'test', level: 'fatal' });

/** The two stores the router writes to, kept in arrays for the tests. */
class MemoryLedger implements CostLedger {
  readonly records: CostRecord[] = [];
  async record(entry: CostRecord): Promise<CostRecord> {
    this.records.push(entry);
    return entry;
  }
  private sum(match: (record: CostRecord) => boolean): number {
    return this.records.filter(match).reduce((total, record) => total + record.costUSD, 0);
  }
  async sumByPersona(personaId: string): Promise<number> {
    return this.sum((r) => r.personaId === personaId);
  }
  async sumByTenant(tenantId: string): Promise<number> {
    return this.sum((r) => r.tenantId === tenantId);
  }
  async sumByAsset(assetId: string): Promise<number> {
    return this.sum((r) => r.assetId === assetId);
  }
  async listByTenant(tenantId: string): Promise<{ items: CostRecord[] }> {
    return { items: this.records.filter((r) => r.tenantId === tenantId) };
  }
}

class MemoryModelCalls implements ModelCallRepository {
  readonly calls: ModelCall[] = [];
  async append(call: ModelCall): Promise<ModelCall> {
    this.calls.push(call);
    return call;
  }
  async listByPipelineRun(runId: string): Promise<ModelCall[]> {
    return this.calls.filter((c) => c.pipelineRunId === runId);
  }
  async listByTenant(tenantId: string): Promise<{ items: ModelCall[] }> {
    return { items: this.calls.filter((c) => c.tenantId === tenantId) };
  }
}

/** A language model that fails or answers as each test says. */
class ScriptedLLM implements LLMProvider {
  readonly capability = 'llm' as const;
  calls = 0;
  constructor(
    readonly vendor: string,
    private readonly behave: (call: number) => ProviderResult<LLMTextOutput> | Error,
  ) {}
  capabilities(): ReturnType<LLMProvider['capabilities']> {
    return { capability: 'llm', vendor: this.vendor, models: ['m'] };
  }
  async healthCheck(): ReturnType<LLMProvider['healthCheck']> {
    return { healthy: true, checkedAt: new Date().toISOString() };
  }
  async generateText(): Promise<ProviderResult<LLMTextOutput>> {
    this.calls += 1;
    const outcome = this.behave(this.calls);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  }
  chat(): never {
    throw new Error('not used in these tests');
  }
  generateStructured(): never {
    throw new Error('not used in these tests');
  }
  classify(): never {
    throw new Error('not used in these tests');
  }
}

function answer(vendor: string, costUSD = 0): ProviderResult<LLMTextOutput> {
  return {
    data: {
      content: `from ${vendor}`,
      finishReason: 'stop',
      inputTokens: 10,
      outputTokens: 5,
      model: 'm',
    },
    telemetry: {
      vendor,
      model: 'm',
      latencyMs: 3,
      costUSD,
      inputUnits: 10,
      outputUnits: 5,
      unitType: 'tokens',
    },
  };
}

function setup(
  providers: ScriptedLLM[],
  options: {
    caps?: Partial<ConstructorParameters<typeof BudgetGuard>[1]>;
    modelCalls?: ModelCallRepository;
  } = {},
) {
  const persistence = { costLedger: new MemoryLedger(), modelCalls: new MemoryModelCalls() };
  const registry = new CapabilityRegistry();
  for (const provider of providers) registry.register(provider);
  const [first, ...rest] = providers.map((p) => p.vendor);
  registry.setRouting({ llm: { default: first!, fallback: rest } } as Parameters<
    CapabilityRegistry['setRouting']
  >[0]);
  const breaker = new CircuitBreakerRegistry({
    errorRatePct: 50,
    cooldownMs: 60_000,
    windowSize: 10,
  });
  const budget = new BudgetGuard(persistence.costLedger, {
    perAssetUSD: 1,
    perPersonaDailyUSD: 5,
    tenantMonthlyUSD: 10,
    ...options.caps,
  });
  const router = new Router(
    registry,
    persistence.costLedger,
    logger,
    breaker,
    budget,
    options.modelCalls ?? persistence.modelCalls,
  );
  const call = (extra: Partial<Parameters<Router['call']>[0]> = {}) =>
    router.call<LLMProvider, LLMTextOutput>(
      {
        capability: 'llm',
        context: { tenantId: TENANT },
        retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 2, jitterPct: 0 },
        ...extra,
      },
      (adapter) => adapter.generateText({ prompt: 'hello', context: { tenantId: TENANT } }),
    );
  return { router, persistence, breaker, call };
}

/** The recording is not awaited by the router: give it a moment. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe('Router: choosing a provider', () => {
  it('uses the first provider and records what the call cost', async () => {
    const main = new ScriptedLLM('main', () => answer('main', 0.02));
    const backup = new ScriptedLLM('backup', () => answer('backup'));
    const { call, persistence } = setup([main, backup]);

    const result = await call({ context: { tenantId: TENANT, pipelineRunId: 'r_1' as never } });
    expect(result.data.content).toBe('from main');
    expect(backup.calls).toBe(0);

    const records = (await persistence.costLedger.listByTenant(TENANT)).items;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      capability: 'llm',
      vendor: 'main',
      costUSD: 0.02,
      inputUnits: 10,
      outputUnits: 5,
      pipelineRunId: 'r_1',
    });
  });

  it('retries a temporary failure on the same provider', async () => {
    const flaky = new ScriptedLLM('flaky', (n) =>
      n === 1 ? new TransientError('busy') : answer('flaky'),
    );
    const { call } = setup([flaky]);
    expect((await call()).data.content).toBe('from flaky');
    expect(flaky.calls).toBe(2);
  });

  it('moves to the fallback when the first provider keeps failing', async () => {
    const down = new ScriptedLLM('down', () => new TransientError('down'));
    const backup = new ScriptedLLM('backup', () => answer('backup'));
    const { call } = setup([down, backup]);
    expect((await call()).data.content).toBe('from backup');
    expect(down.calls).toBe(2);
  });

  it('does not try another provider for a request that is itself wrong', async () => {
    const strict = new ScriptedLLM('strict', () => new ValidationError('bad prompt'));
    const backup = new ScriptedLLM('backup', () => answer('backup'));
    const { call } = setup([strict, backup]);
    await expect(call()).rejects.toBeInstanceOf(ValidationError);
    expect(strict.calls).toBe(1);
    expect(backup.calls).toBe(0);
  });

  it('fails with the last error when every provider fails', async () => {
    const a = new ScriptedLLM('a', () => new TransientError('a is down'));
    const b = new ScriptedLLM('b', () => new FatalError('b broke'));
    const { call } = setup([a, b]);
    await expect(call()).rejects.toThrow('b broke');
  });

  it('uses only the named provider when the call names one', async () => {
    const main = new ScriptedLLM('main', () => answer('main'));
    const other = new ScriptedLLM('other', () => new TransientError('other is down'));
    const { call } = setup([main, other]);
    await expect(call({ vendor: 'other' })).rejects.toThrow('other is down');
    expect(main.calls).toBe(0);
  });

  it('skips a provider that is not registered', async () => {
    const backup = new ScriptedLLM('backup', () => answer('backup'));
    const { router } = setup([backup]);
    const result = await router.call<LLMProvider, LLMTextOutput>(
      { capability: 'llm', context: { tenantId: TENANT }, vendor: undefined as never },
      (adapter) => adapter.generateText({ prompt: 'x', context: { tenantId: TENANT } }),
    );
    expect(result.data.content).toBe('from backup');
  });

  it('stops calling a provider that keeps failing, and goes straight to the fallback', async () => {
    const down = new ScriptedLLM('down', () => new FatalError('down'));
    const backup = new ScriptedLLM('backup', () => answer('backup'));
    const { call } = setup([down, backup]);
    // The breaker judges a provider once it has seen five calls.
    for (let i = 0; i < 5; i += 1) await call();
    expect(down.calls).toBe(5);
    const result = await call();
    expect(down.calls).toBe(5);
    expect(result.data.content).toBe('from backup');
  });
});

describe('Router: the spending caps', () => {
  it('refuses a call whose estimated cost would pass the monthly cap', async () => {
    const main = new ScriptedLLM('main', () => answer('main', 6));
    const { call } = setup([main], { caps: { tenantMonthlyUSD: 10 } });

    await call({ estimatedCostUSD: 6 });
    await expect(call({ estimatedCostUSD: 6 })).rejects.toThrow(
      /Budget guard denied.*tenant-monthly/,
    );
    expect(main.calls).toBe(1);
  });

  it('refuses a call that would pass the daily cap of a persona', async () => {
    const main = new ScriptedLLM('main', () => answer('main', 4));
    const { call } = setup([main], { caps: { perPersonaDailyUSD: 5 } });
    const context = { tenantId: TENANT, personaId: 'p_1' as never };
    await call({ context, estimatedCostUSD: 4 });
    await expect(call({ context, estimatedCostUSD: 4 })).rejects.toThrow(/persona-daily/);
  });

  it('does not check the caps for a call that declares no cost', async () => {
    const main = new ScriptedLLM('main', () => answer('main', 100));
    const { call } = setup([main], { caps: { tenantMonthlyUSD: 1 } });
    await call();
    await expect(call()).resolves.toBeDefined();
  });
});

describe('Router: recording every call', () => {
  let main: ScriptedLLM;
  beforeEach(() => {
    main = new ScriptedLLM('main', () => answer('main', 0.01));
  });

  it('records what was sent, what came back and the prompt version', async () => {
    const { call, persistence } = setup([main]);
    await call({
      context: {
        tenantId: TENANT,
        personaId: 'p_1' as never,
        pipelineRunId: 'r_7' as never,
        prompt: { templateId: 'pt_1', version: '1.2.0', hash: 'abc' },
      },
    });
    await settle();

    const calls = await persistence.modelCalls.listByPipelineRun('r_7' as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      tenantId: TENANT,
      personaId: 'p_1',
      capability: 'llm',
      vendor: 'main',
      model: 'm',
      method: 'generateText',
      input: { prompt: 'hello' },
      output: { content: 'from main' },
      telemetry: { costUSD: 0.01 },
      prompt: { templateId: 'pt_1', version: '1.2.0', hash: 'abc' },
    });
    expect(calls[0]!.id).toMatch(/^mc_/);
  });

  it('records a failed call with its error', async () => {
    const down = new ScriptedLLM('down', () => new FatalError('it broke'));
    const { call, persistence } = setup([down]);
    await expect(
      call({ context: { tenantId: TENANT, pipelineRunId: 'r_8' as never } }),
    ).rejects.toThrow();
    await settle();
    const calls = await persistence.modelCalls.listByPipelineRun('r_8' as never);
    expect(calls[0]).toMatchObject({ error: { name: 'FatalError', message: 'it broke' } });
    expect(calls[0]).not.toHaveProperty('output');
  });

  it('replaces binary data and very long strings by their size', async () => {
    const { router, persistence } = setup([main]);
    await router.call<LLMProvider, LLMTextOutput>(
      { capability: 'llm', context: { tenantId: TENANT, pipelineRunId: 'r_9' as never } },
      (adapter) =>
        adapter.generateText({
          prompt: 'x'.repeat(10_000),
          context: { tenantId: TENANT },
          ...({ image: Buffer.from('not really an image') } as object),
        }),
    );
    await settle();
    const [recorded] = await persistence.modelCalls.listByPipelineRun('r_9' as never);
    const input = recorded!.input as { prompt: string; image: unknown };
    expect(input.prompt.length).toBeLessThan(400);
    expect(input.prompt).toContain('total 10000 chars');
    expect(JSON.stringify(input.image)).not.toContain('bm90IHJlYWxseQ');
  });

  it('never fails the work when the call cannot be recorded', async () => {
    const broken: ModelCallRepository = {
      append: vi.fn(async () => {
        throw new Error('the database is gone');
      }),
      listByPipelineRun: async () => [],
      listByTenant: async () => ({ items: [] }),
    };
    const { call } = setup([main], { modelCalls: broken });
    await expect(call()).resolves.toMatchObject({ data: { content: 'from main' } });
    await settle();
    expect(broken.append).toHaveBeenCalledTimes(1);
  });
});
