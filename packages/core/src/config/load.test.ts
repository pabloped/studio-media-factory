import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './load.js';

const baseEnv = {
  NODE_ENV: 'development',
  SERVICE_NAME: 'api',
  BASE_URL: 'http://localhost:3000',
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
