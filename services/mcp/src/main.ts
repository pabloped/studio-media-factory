#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient } from '@aivg/agent-tools';
import { loadMcpConfig, McpConfigError } from './config.js';
import { createServer } from './server.js';

// Standard output carries the protocol, so every message for a person goes to
// standard error.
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

  const server = createServer(new ApiClient(config), {
    level: config.level,
    ...(config.voiceSamplesDir !== undefined && { voiceSamplesDir: config.voiceSamplesDir }),
  });
  await server.connect(new StdioServerTransport());
  console.error(
    `Studio Media Factory MCP server ready. App: ${config.apiUrl}. Level: ${config.level}.`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
