#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient, type ToolOptions } from '@aivg/agent-tools';
import { loadMcpConfig, McpConfigError } from './config.js';
import { createHttpApp, isLoopback, listen, MCP_PATH } from './http.js';
import { createServer } from './server.js';

// Over stdio, standard output carries the protocol, so every message for a
// person goes to standard error. Over HTTP they go there as well.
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

  const api = new ApiClient(config);
  const options: ToolOptions = {
    level: config.level,
    ...(config.voiceSamplesDir !== undefined && { voiceSamplesDir: config.voiceSamplesDir }),
  };

  if (config.http) {
    const { host, port } = config.http;
    const server = await listen(createHttpApp(api, options, config.http), host, port);
    const shutdown = (): void => {
      server.close(() => process.exit(0));
      // A client may hold a connection open. Do not wait for it.
      server.closeAllConnections();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    const shownHost = host.includes(':') ? `[${host}]` : host;
    console.error(
      `Studio Media Factory MCP server ready at http://${shownHost}:${port}${MCP_PATH}. App: ${config.apiUrl}. Level: ${config.level}.`,
    );
    if (!isLoopback(host)) {
      console.error(
        `Warning: ${host} can be reached from other computers, and the key travels unencrypted over HTTP. Put HTTPS in front of the server before you use it outside this computer.`,
      );
    }
    return;
  }

  await createServer(api, options).connect(new StdioServerTransport());
  console.error(
    `Studio Media Factory MCP server ready. App: ${config.apiUrl}. Level: ${config.level}.`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
