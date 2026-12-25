/** What the server needs to reach the app: its address and the operator key. */
export interface McpConfig {
  apiUrl: string;
  apiKey: string;
}

/** A setup problem. The message is shown to the person who starts the server. */
export class McpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpConfigError';
  }
}

export const DEFAULT_API_URL = 'http://localhost:3000';

/**
 * Read the settings from the environment.
 *
 * - `SMF_API_KEY`, or `API_KEY_OPERATOR` when the first is not set: the
 *   operator key. The admin key is never read, so the tools cannot reach the
 *   routes that only an administrator may call.
 * - `SMF_API_URL`: the address of the app, without `/api/v1`.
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

  return { apiUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, apiKey };
}

function firstValue(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}
