import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createTools, describeTools, type ApiClient, type ToolOptions } from '@aivg/agent-tools';
import type { ToolCallListener } from './call-log.js';
import { registerTools } from './tools.js';

export const SERVER_NAME = 'studio-media-factory';
export const SERVER_VERSION = '0.1.0';

/**
 * Build the server with its tools. It does not open a connection: the caller
 * connects it to a transport, stdio in production and an in-memory pair in
 * the tests. `onToolCall` is told about each tool call when it has ended.
 */
export function createServer(
  api: ApiClient,
  options: ToolOptions = {},
  onToolCall?: ToolCallListener,
): McpServer {
  const tools = createTools(api, options);
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    // Guidance for the model, sent when the client connects.
    { instructions: describeTools(tools) },
  );
  registerTools(server, tools, onToolCall);
  return server;
}
