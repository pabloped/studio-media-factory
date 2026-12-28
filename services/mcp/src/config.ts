import { isAbsolute } from 'node:path';
import { TOOL_LEVELS, type ToolLevel } from '@aivg/agent-tools';

/** What the server needs: the app, the operator key and how much it may do. */
export interface McpConfig {
  apiUrl: string;
  apiKey: string;
  /** Which tools the client is offered. */
  level: ToolLevel;
  /** Folder of voice recordings a persona's voice may be cloned from. */
  voiceSamplesDir?: string;
  /** Set when the server listens on HTTP. Without it, it speaks over stdio. */
  http?: McpHttpConfig;
  /** How much the server writes about what it does. */
  logLevel: LogLevel;
}

const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Where the HTTP server listens, and the key a client must send to it. */
export interface McpHttpConfig {
  host: string;
  port: number;
  key: string;
}

/** A setup problem. The message is shown to the person who starts the server. */
export class McpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpConfigError';
  }
}

export const DEFAULT_API_URL = 'http://localhost:3000';
export const DEFAULT_HTTP_HOST = '127.0.0.1';
export const DEFAULT_HTTP_PORT = 3333;
/** The same minimum the app asks of its own keys. */
export const HTTP_KEY_MIN_LENGTH = 32;

const TRANSPORTS = ['stdio', 'http'] as const;

/**
 * Read the settings from the environment.
 *
 * - `SMF_API_KEY`, or `API_KEY_OPERATOR` when the first is not set: the
 *   operator key. The admin key is never read, so the tools cannot reach the
 *   routes that only an administrator may call.
 * - `SMF_API_URL`: the address of the app, without `/api/v1`.
 * - `SMF_MCP_LEVEL`: `create` (the default), `review` or `publish`. Each level
 *   adds tools to the one before it.
 * - `SMF_VOICE_SAMPLES_DIR`: a folder of voice recordings. When it is set, a
 *   tool can clone the voice of a persona from a file in it.
 * - `SMF_MCP_TRANSPORT`: `stdio` (the default) or `http`.
 * - `SMF_MCP_LOG_LEVEL`: `info` (the default) writes one line for each tool
 *   call, with its input and the start of its result. `debug` writes the whole
 *   result. `error` writes none.
 *
 * Only for `http`:
 *
 * - `SMF_MCP_HTTP_KEY`, or `MCP_HTTP_KEY` when the first is not set: the key a
 *   client sends to this server. It is not a key of the app. A client that
 *   held the operator key could call the app directly and go around the level.
 * - `SMF_MCP_HOST`: the address to listen on. Default: `127.0.0.1`.
 * - `SMF_MCP_PORT`: the port. Default: 3333.
 */
export function loadMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const apiKey = firstValue(env.SMF_API_KEY, env.API_KEY_OPERATOR);
  if (!apiKey) {
    throw new McpConfigError(
      [
        'No API key for the Studio Media Factory MCP server.',
        'Start it with ./scripts/mcp-server.sh, which reads the operator key from .env,',
        'or set SMF_API_KEY. Create the keys with ./scripts/setup-api-keys.sh.',
      ].join('\n'),
    );
  }

  const rawUrl = firstValue(env.SMF_API_URL) ?? DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new McpConfigError(`SMF_API_URL is not a valid address: ${rawUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new McpConfigError(`SMF_API_URL must start with http:// or https://: ${rawUrl}`);
  }
  if (url.username || url.password) {
    throw new McpConfigError('SMF_API_URL must not contain a user name or a password.');
  }

  const rawLevel = firstValue(env.SMF_MCP_LEVEL) ?? 'create';
  if (!isToolLevel(rawLevel)) {
    throw new McpConfigError(
      `SMF_MCP_LEVEL must be one of ${TOOL_LEVELS.join(', ')}. It is: ${rawLevel}`,
    );
  }

  const voiceSamplesDir = firstValue(env.SMF_VOICE_SAMPLES_DIR);
  if (voiceSamplesDir !== undefined && !isAbsolute(voiceSamplesDir)) {
    throw new McpConfigError(
      `SMF_VOICE_SAMPLES_DIR must be an absolute path. It is: ${voiceSamplesDir}`,
    );
  }

  const transport = firstValue(env.SMF_MCP_TRANSPORT) ?? 'stdio';
  if (!(TRANSPORTS as readonly string[]).includes(transport)) {
    throw new McpConfigError(
      `SMF_MCP_TRANSPORT must be one of ${TRANSPORTS.join(', ')}. It is: ${transport}`,
    );
  }

  const logLevel = firstValue(env.SMF_MCP_LOG_LEVEL) ?? 'info';
  if (!(LOG_LEVELS as readonly string[]).includes(logLevel)) {
    throw new McpConfigError(
      `SMF_MCP_LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}. It is: ${logLevel}`,
    );
  }

  return {
    apiUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
    apiKey,
    level: rawLevel,
    logLevel: logLevel as LogLevel,
    ...(voiceSamplesDir !== undefined && { voiceSamplesDir }),
    ...(transport === 'http' && { http: loadHttpConfig(env, apiKey) }),
  };
}

function loadHttpConfig(env: NodeJS.ProcessEnv, apiKey: string): McpHttpConfig {
  const key = firstValue(env.SMF_MCP_HTTP_KEY, env.MCP_HTTP_KEY);
  if (!key) {
    throw new McpConfigError(
      [
        'No key for the HTTP transport of the MCP server.',
        'Create it with ./scripts/setup-api-keys.sh, which writes MCP_HTTP_KEY in .env,',
        'then start the server with ./scripts/mcp-server.sh --http.',
      ].join('\n'),
    );
  }
  if (key.length < HTTP_KEY_MIN_LENGTH) {
    throw new McpConfigError(
      `MCP_HTTP_KEY must have at least ${HTTP_KEY_MIN_LENGTH} characters. Create it with ./scripts/setup-api-keys.sh.`,
    );
  }
  if (key === apiKey) {
    throw new McpConfigError(
      'MCP_HTTP_KEY must be different from the API key of the app. A client is given this key, and it must not open the API.',
    );
  }

  const host = firstValue(env.SMF_MCP_HOST) ?? DEFAULT_HTTP_HOST;
  const rawPort = firstValue(env.SMF_MCP_PORT);
  const port = rawPort === undefined ? DEFAULT_HTTP_PORT : Number(rawPort);
  if (!/^\d+$/.test(rawPort ?? '0') || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new McpConfigError(
      `SMF_MCP_PORT must be a port number from 1 to 65535. It is: ${rawPort}`,
    );
  }

  return { host, port, key };
}

function isToolLevel(value: string): value is ToolLevel {
  return (TOOL_LEVELS as readonly string[]).includes(value);
}

function firstValue(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}
