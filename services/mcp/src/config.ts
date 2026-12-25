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
 * - `SMF_MCP_LEVEL`: `create` (the default), `review` or `publish`. Each level
 *   adds tools to the one before it.
 * - `SMF_VOICE_SAMPLES_DIR`: a folder of voice recordings. When it is set, a
 *   tool can clone the voice of a persona from a file in it.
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

  return {
    apiUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
    apiKey,
    level: rawLevel,
    ...(voiceSamplesDir !== undefined && { voiceSamplesDir }),
  };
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
