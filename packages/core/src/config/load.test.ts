import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './load.js';

const baseEnv = {
  NODE_ENV: 'development',
  SERVICE_NAME: 'api',
  BASE_URL: 'http://localhost:3000',
  API_KEY_OPERATOR: 'test-operator-key-0000000000000000000001',
  API_KEY_ADMIN: 'test-admin-key-00000000000000000000000002',
  DATABASE_URL: 'postgres://x:y@localhost:5432/db',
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
  WEBHOOK_INBOUND_SECRET: 'sekret',
  COST_PER_ASSET_USD_DEFAULT: '0.5',
  COST_PER_PERSONA_DAILY_USD_DEFAULT: '25',
  COST_TENANT_MONTHLY_USD_DEFAULT: '1000',
} satisfies NodeJS.ProcessEnv;

describe('loadConfig', () => {
  it('parses a valid environment', () => {
    const config = loadConfig(baseEnv);
    expect(config.SERVICE_NAME).toBe('api');
    expect(config.HOST).toBe('127.0.0.1');
    expect(config.QUEUE_BACKEND).toBe('in-memory');
    expect(config.COST_PER_ASSET_USD_DEFAULT).toBe(0.5);
  });

  it('refuses a queue it does not have, and says how to run the app', () => {
    const env = { ...baseEnv, QUEUE_BACKEND: 'redis' };
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(/QUEUE_BACKEND/);
    expect(() => loadConfig(env)).toThrow(/not available yet/);
    expect(() => loadConfig(env)).toThrow(/npm run dev:all/);
    expect(loadConfig({ ...baseEnv, QUEUE_BACKEND: 'in-memory' }).QUEUE_BACKEND).toBe('in-memory');
  });

  it('fails fast when required vars are missing', () => {
    // DATABASE_URL is now optional (in-memory fallback). Pick a still-required
    // var as the canary.
    const env = { ...baseEnv } as NodeJS.ProcessEnv;
    delete env.WEBHOOK_INBOUND_SECRET;
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });

  it('rejects invalid URLs', () => {
    expect(() => loadConfig({ ...baseEnv, BASE_URL: 'not-a-url' })).toThrow(ConfigError);
  });
});

describe('loadConfig: API keys', () => {
  function issuesOf(env: NodeJS.ProcessEnv): ReadonlyArray<{ path: string; message: string }> {
    try {
      loadConfig(env);
    } catch (error: unknown) {
      if (error instanceof ConfigError) return error.issues;
      throw error;
    }
    return [];
  }

  it('reads the two keys', () => {
    const config = loadConfig(baseEnv);
    expect(config.API_KEY_OPERATOR).toBe(baseEnv.API_KEY_OPERATOR);
    expect(config.API_KEY_ADMIN).toBe(baseEnv.API_KEY_ADMIN);
  });

  it.each(['API_KEY_OPERATOR', 'API_KEY_ADMIN'] as const)(
    'does not start without %s, and says how to create it',
    (key) => {
      const env = { ...baseEnv } as NodeJS.ProcessEnv;
      delete env[key];
      const issues = issuesOf(env);
      expect(issues.map((i) => i.path)).toEqual([key]);
      expect(issues[0]?.message).toContain('setup-api-keys.sh');
    },
  );

  it.each([
    ['an empty key', ''],
    ['a short key', 'short-key'],
    ['a key one character too short', 'x'.repeat(31)],
  ])('does not start with %s', (_name, value) => {
    const issues = issuesOf({ ...baseEnv, API_KEY_OPERATOR: value });
    expect(issues.map((i) => i.path)).toEqual(['API_KEY_OPERATOR']);
    expect(issues[0]?.message).toContain('setup-api-keys.sh');
  });

  it('accepts a key of exactly the minimum length', () => {
    expect(() => loadConfig({ ...baseEnv, API_KEY_OPERATOR: 'x'.repeat(32) })).not.toThrow();
  });

  it('does not start when the two keys are the same', () => {
    const issues = issuesOf({ ...baseEnv, API_KEY_ADMIN: baseEnv.API_KEY_OPERATOR });
    expect(issues).toEqual([
      { path: 'API_KEY_ADMIN', message: 'must be different from API_KEY_OPERATOR' },
    ]);
  });

  it('does not print a key in the error message', () => {
    const secret = 'do-not-print-this-key';
    try {
      loadConfig({ ...baseEnv, API_KEY_ADMIN: secret });
      expect.unreachable('the short key should have been rejected');
    } catch (error: unknown) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});

describe('loadConfig: the hosted language model', () => {
  it('is off by default, with the cheapest model as its default', () => {
    const config = loadConfig(baseEnv);
    expect(config.ANTHROPIC_LLM_PROVIDER_ENABLED).toBe(false);
    expect(config.ANTHROPIC_MODEL).toBe('claude-haiku-5-5');
    expect(config.ANTHROPIC_MAX_TOKENS).toBe(16_000);
    expect(config.ANTHROPIC_API_KEY).toBeUndefined();
    expect(config.ANTHROPIC_EFFORT).toBeUndefined();
  });

  it('reads its settings', () => {
    const config = loadConfig({
      ...baseEnv,
      ANTHROPIC_LLM_PROVIDER_ENABLED: 'true',
      ANTHROPIC_MODEL: 'claude-opus-5-6',
      ANTHROPIC_EFFORT: 'low',
      ANTHROPIC_MAX_TOKENS: '4000',
    });
    expect(config).toMatchObject({
      ANTHROPIC_LLM_PROVIDER_ENABLED: true,
      ANTHROPIC_MODEL: 'claude-opus-5-6',
      ANTHROPIC_EFFORT: 'low',
      ANTHROPIC_MAX_TOKENS: 4_000,
    });
  });

  it('refuses an effort that does not exist', () => {
    expect(() => loadConfig({ ...baseEnv, ANTHROPIC_EFFORT: 'extreme' })).toThrow(ConfigError);
  });
});
