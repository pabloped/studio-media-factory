import { describe, expect, it } from 'vitest';
import { createLogger, loadConfig } from '@aivg/core';
import type { LLMProvider } from '@aivg/providers';
import { bootstrapRuntime } from './bootstrap.js';

const base = {
  NODE_ENV: 'test',
  SERVICE_NAME: 'all',
  BASE_URL: 'http://localhost:3000',
  API_KEY_OPERATOR: 'test-operator-key-0000000000000000000001',
  API_KEY_ADMIN: 'test-admin-key-00000000000000000000000002',
  REDIS_URL: 'redis://localhost:6379',
  STORAGE_ENDPOINT: 'http://localhost:9000',
  STORAGE_REGION: 'us-east-1',
  STORAGE_BUCKET: 'b',
  STORAGE_ACCESS_KEY_ID: 'k',
  STORAGE_SECRET_ACCESS_KEY: 's',
  LLM_DEFAULT_VENDOR: 'mock',
  IMAGE_DEFAULT_VENDOR: 'mock',
  VOICE_DEFAULT_VENDOR: 'mock',
  VIDEO_DEFAULT_VENDOR: 'mock',
  LIPSYNC_DEFAULT_VENDOR: 'mock',
  SUBTITLE_DEFAULT_VENDOR: 'mock',
  EDITING_DEFAULT_VENDOR: 'mock',
  WEBHOOK_INBOUND_SECRET: 's3cret',
  COST_PER_ASSET_USD_DEFAULT: '0.5',
  COST_PER_PERSONA_DAILY_USD_DEFAULT: '25',
  COST_TENANT_MONTHLY_USD_DEFAULT: '1000',
} satisfies NodeJS.ProcessEnv;

async function boot(extra: NodeJS.ProcessEnv = {}): ReturnType<typeof bootstrapRuntime> {
  return bootstrapRuntime({
    config: loadConfig({ ...base, ...extra }),
    logger: createLogger({ service: 'test', level: 'fatal' }),
  });
}

describe('bootstrapRuntime: the hosted language model', () => {
  it('is not registered by default', async () => {
    const runtime = await boot();
    expect(() => runtime.registry.get('llm', 'anthropic')).toThrow();
    expect(runtime.registry.fallbackChain('llm')).toEqual(['mock', 'mock']);
  });

  it('is registered when it is turned on, with the configured model', async () => {
    const runtime = await boot({
      ANTHROPIC_LLM_PROVIDER_ENABLED: 'true',
      ANTHROPIC_API_KEY: 'test-key-not-real',
      ANTHROPIC_MODEL: 'claude-sonnet-5-6',
    });
    const provider = runtime.registry.get<LLMProvider>('llm', 'anthropic');
    expect(provider.vendor).toBe('anthropic');
    expect(provider.capabilities().models).toEqual(['claude-sonnet-5-6']);
  });

  it('is never a fallback for a local model, even when it is on', async () => {
    const runtime = await boot({
      ANTHROPIC_LLM_PROVIDER_ENABLED: 'true',
      ANTHROPIC_API_KEY: 'test-key-not-real',
      LOCAL_LLM_PROVIDER_ENABLED: 'true',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
      LLM_DEFAULT_VENDOR: 'local-ollama',
    });
    expect(runtime.registry.fallbackChain('llm')).not.toContain('anthropic');
  });

  it('is the first choice only when it is named as the default', async () => {
    const runtime = await boot({
      ANTHROPIC_LLM_PROVIDER_ENABLED: 'true',
      ANTHROPIC_API_KEY: 'test-key-not-real',
      LLM_DEFAULT_VENDOR: 'anthropic',
    });
    expect(runtime.registry.fallbackChain('llm')[0]).toBe('anthropic');
  });
});

describe('bootstrapRuntime: defaults', () => {
  it('seeds the default tenant once', async () => {
    const runtime = await boot();
    const tenants = await runtime.persistence.tenants.list();
    expect(tenants.map((t) => t.name)).toEqual(['default']);
  });

  it('registers a simulated provider for every capability', async () => {
    const runtime = await boot();
    for (const capability of [
      'llm',
      'image',
      'voice',
      'video',
      'lipsync',
      'subtitle',
      'editing',
    ] as const) {
      expect(runtime.registry.get(capability, 'mock').vendor, capability).toBe('mock');
    }
  });
});
