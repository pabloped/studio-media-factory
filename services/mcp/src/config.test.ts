import { describe, expect, it } from 'vitest';
import {
  DEFAULT_API_URL,
  DEFAULT_HTTP_HOST,
  DEFAULT_HTTP_PORT,
  loadMcpConfig,
  McpConfigError,
} from './config.js';

const KEY = 'test-operator-key-0000000000000000000001';

describe('loadMcpConfig', () => {
  it('reads the key from SMF_API_KEY and uses the default address', () => {
    expect(loadMcpConfig({ SMF_API_KEY: KEY })).toEqual({
      apiUrl: DEFAULT_API_URL,
      apiKey: KEY,
      level: 'create',
      logLevel: 'info',
    });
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

  it.each(['create', 'review', 'publish'] as const)('accepts the level %s', (level) => {
    expect(loadMcpConfig({ SMF_API_KEY: KEY, SMF_MCP_LEVEL: level }).level).toBe(level);
  });

  it.each(['admin', 'PUBLISH', 'all', '3'])(
    'refuses the level %s, naming the valid ones',
    (level) => {
      expect(() => loadMcpConfig({ SMF_API_KEY: KEY, SMF_MCP_LEVEL: level })).toThrow(
        /create, review, publish/,
      );
    },
  );

  it('reads the voice samples folder only as an absolute path', () => {
    expect(
      loadMcpConfig({ SMF_API_KEY: KEY, SMF_VOICE_SAMPLES_DIR: '/data/voices' }).voiceSamplesDir,
    ).toBe('/data/voices');
    expect(loadMcpConfig({ SMF_API_KEY: KEY })).not.toHaveProperty('voiceSamplesDir');
    expect(() => loadMcpConfig({ SMF_API_KEY: KEY, SMF_VOICE_SAMPLES_DIR: 'voices' })).toThrow(
      McpConfigError,
    );
  });

  it('never puts the key in an error message', () => {
    try {
      loadMcpConfig({ SMF_API_KEY: KEY, SMF_API_URL: 'nope' });
    } catch (error: unknown) {
      expect((error as Error).message).not.toContain(KEY);
    }
  });
});

describe('loadMcpConfig: the log level', () => {
  it.each(['trace', 'debug', 'info', 'warn', 'error', 'fatal'])('accepts %s', (level) => {
    expect(loadMcpConfig({ SMF_API_KEY: KEY, SMF_MCP_LOG_LEVEL: level }).logLevel).toBe(level);
  });

  it('refuses a level it does not have', () => {
    expect(() => loadMcpConfig({ SMF_API_KEY: KEY, SMF_MCP_LOG_LEVEL: 'loud' })).toThrow(
      /SMF_MCP_LOG_LEVEL must be one of trace, debug, info, warn, error, fatal/,
    );
  });
});

describe('loadMcpConfig: the HTTP transport', () => {
  const HTTP_KEY = 'test-mcp-http-key-00000000000000000000003';
  const base = { SMF_API_KEY: KEY, SMF_MCP_TRANSPORT: 'http', SMF_MCP_HTTP_KEY: HTTP_KEY };

  it('is off by default, also when its key is set', () => {
    expect(loadMcpConfig({ SMF_API_KEY: KEY, MCP_HTTP_KEY: HTTP_KEY }).http).toBeUndefined();
    expect(loadMcpConfig({ SMF_API_KEY: KEY, SMF_MCP_TRANSPORT: 'stdio' }).http).toBeUndefined();
  });

  it('listens on this computer only, on the default port', () => {
    expect(loadMcpConfig(base).http).toEqual({
      host: DEFAULT_HTTP_HOST,
      port: DEFAULT_HTTP_PORT,
      key: HTTP_KEY,
    });
    expect(DEFAULT_HTTP_HOST).toBe('127.0.0.1');
  });

  it('falls back to MCP_HTTP_KEY, and prefers SMF_MCP_HTTP_KEY', () => {
    const other = 'another-mcp-http-key-0000000000000000004';
    expect(
      loadMcpConfig({ SMF_API_KEY: KEY, SMF_MCP_TRANSPORT: 'http', MCP_HTTP_KEY: HTTP_KEY }).http
        ?.key,
    ).toBe(HTTP_KEY);
    expect(loadMcpConfig({ ...base, MCP_HTTP_KEY: other }).http?.key).toBe(HTTP_KEY);
  });

  it('reads the host and the port', () => {
    const http = loadMcpConfig({ ...base, SMF_MCP_HOST: '0.0.0.0', SMF_MCP_PORT: '4100' }).http;
    expect(http).toMatchObject({ host: '0.0.0.0', port: 4100 });
  });

  it('stops with instructions when it has no key of its own', () => {
    const env = { SMF_API_KEY: KEY, SMF_MCP_TRANSPORT: 'http' };
    expect(() => loadMcpConfig(env)).toThrow(McpConfigError);
    expect(() => loadMcpConfig(env)).toThrow(/setup-api-keys\.sh/);
    expect(() => loadMcpConfig(env)).toThrow(/mcp-server\.sh --http/);
  });

  it('never starts without a key: an empty one counts as missing', () => {
    expect(() => loadMcpConfig({ ...base, SMF_MCP_HTTP_KEY: '   ' })).toThrow(/No key/);
  });

  it('refuses a short key', () => {
    expect(() => loadMcpConfig({ ...base, SMF_MCP_HTTP_KEY: 'too-short' })).toThrow(
      /at least 32 characters/,
    );
  });

  it('refuses the key of the app: a client must not be handed the API', () => {
    expect(() => loadMcpConfig({ ...base, SMF_MCP_HTTP_KEY: KEY })).toThrow(/must be different/);
  });

  it.each(['0', '65536', '-1', '33.5', 'abc', '3333x'])('refuses the port %s', (port) => {
    expect(() => loadMcpConfig({ ...base, SMF_MCP_PORT: port })).toThrow(/SMF_MCP_PORT/);
  });

  it('refuses a transport it does not have', () => {
    expect(() => loadMcpConfig({ SMF_API_KEY: KEY, SMF_MCP_TRANSPORT: 'sse' })).toThrow(
      /SMF_MCP_TRANSPORT must be one of stdio, http/,
    );
  });

  it('does not put a key in an error message', () => {
    for (const env of [
      { ...base, SMF_MCP_HTTP_KEY: KEY },
      { ...base, SMF_MCP_PORT: 'abc' },
    ]) {
      try {
        loadMcpConfig(env);
        expect.unreachable();
      } catch (error) {
        expect((error as Error).message).not.toContain(KEY);
        expect((error as Error).message).not.toContain(HTTP_KEY);
      }
    }
  });
});
