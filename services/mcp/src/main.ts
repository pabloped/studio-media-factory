#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient, type ToolOptions } from '@aivg/agent-tools';
import { createLogger } from '@aivg/core';
import { logToolCalls } from './call-log.js';
import { loadMcpConfig, McpConfigError } from './config.js';
import { createHttpApp, isLoopback, listen, MCP_PATH } from './http.js';
import { createServer } from './server.js';

// Over stdio, standard output carries the protocol, so everything the server
// writes about itself goes to standard error. Over HTTP it goes there as well.
async function main(): Promise<void> {
  let config: ReturnType<typeof loadMcpConfig>;
  try {
    config = loadMcpConfig();
  } catch (error: unknown) {
    if (error instanceof McpConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger({ service: 'mcp', level: config.logLevel, destination: 'stderr' });
  const onToolCall = logToolCalls(logger);
  const api = new ApiClient(config);
  const options: ToolOptions = {
    level: config.level,
    ...(config.voiceSamplesDir !== undefined && { voiceSamplesDir: config.voiceSamplesDir }),
  };

  if (config.http) {
    const { host, port } = config.http;
    const app = createHttpApp(api, options, config.http, onToolCall);
    const server = await listen(app, host, port, logger);
    const shutdown = (): void => {
      server.close(() => process.exit(0));
      // A client may hold a connection open. Do not wait for it.
      server.closeAllConnections();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    const shownHost = host.includes(':') ? `[${host}]` : host;
    const url = `http://${shownHost}:${port}${MCP_PATH}`;
    logger.info(
      { transport: 'http', url, app: config.apiUrl, toolLevel: config.level },
      `Studio Media Factory MCP server ready at ${url}`,
    );
    if (!isLoopback(host)) {
      logger.warn(
        { host },
        `${host} can be reached from other computers, and the key travels unencrypted over HTTP. Put HTTPS in front of the server before you use it outside this computer.`,
      );
    }
    return;
  }

  await createServer(api, options, onToolCall).connect(new StdioServerTransport());
  logger.info(
    { transport: 'stdio', app: config.apiUrl, toolLevel: config.level },
    'Studio Media Factory MCP server ready',
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
