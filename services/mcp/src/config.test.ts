import { describe, expect, it } from 'vitest';
import { DEFAULT_API_URL, loadMcpConfig, McpConfigError } from './config.js';

const KEY = 'test-operator-key-0000000000000000000001';

describe('loadMcpConfig', () => {
  it('reads the key from SMF_API_KEY and uses the default address', () => {
    expect(loadMcpConfig({ SMF_API_KEY: KEY })).toEqual({ apiUrl: DEFAULT_API_URL, apiKey: KEY });
  });

  it('falls back to API_KEY_OPERATOR', () => {
    expect(loadMcpConfig({ API_KEY_OPERATOR: KEY }).apiKey).toBe(KEY);
  });

  it('prefers SMF_API_KEY over API_KEY_OPERATOR', () => {
    expect(loadMcpConfig({ SMF_API_KEY: KEY, API_KEY_OPERATOR: 'other' }).apiKey).toBe(KEY);
  });

  it('never uses the admin key', () => {
    expect(() =>
      loadMcpConfig({ API_KEY_ADMIN: 'test-admin-key-00000000000000000000000002' }),
    ).toThrow(McpConfigError);
  });

  it.each([{}, { SMF_API_KEY: '' }, { SMF_API_KEY: '   ' }])(
    'stops with instructions when there is no key (%o)',
    (env) => {
      expect(() => loadMcpConfig(env)).toThrow(/mcp-server\.sh/);
      expect(() => loadMcpConfig(env)).toThrow(/setup-api-keys\.sh/);
    },
  );

  it('trims the key', () => {
    expect(loadMcpConfig({ SMF_API_KEY: `  ${KEY}\n` }).apiKey).toBe(KEY);
  });

  it('reads another address and drops a trailing slash', () => {
    expect(loadMcpConfig({ SMF_API_KEY: KEY, SMF_API_URL: 'http://127.0.0.1:4000/' }).apiUrl).toBe(
      'http://127.0.0.1:4000',
    );
  });

  it.each(['not a url', 'ftp://localhost:3000', 'localhost:3000'])(
    'refuses the address %s',
    (url) => {
      expect(() => loadMcpConfig({ SMF_API_KEY: KEY, SMF_API_URL: url })).toThrow(McpConfigError);
    },
  );

  it('refuses an address that carries a password, without repeating it', () => {
    const load = (): unknown =>
      loadMcpConfig({ SMF_API_KEY: KEY, SMF_API_URL: 'http://user:hunter2@localhost:3000' });
    expect(load).toThrow(McpConfigError);
    try {
      load();
    } catch (error: unknown) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });

  it('never puts the key in an error message', () => {
    try {
      loadMcpConfig({ SMF_API_KEY: KEY, SMF_API_URL: 'nope' });
    } catch (error: unknown) {
      expect((error as Error).message).not.toContain(KEY);
    }
  });
});
