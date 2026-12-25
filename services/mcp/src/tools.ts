import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { AgentTool, ToolOutcome } from '@aivg/agent-tools';

/**
 * Offer the tools to an MCP client. The tools themselves are in
 * `@aivg/agent-tools`: this only translates between a tool and the protocol.
 */
export function registerTools(server: McpServer, tools: readonly AgentTool[]): void {
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.shape,
        annotations: {
          readOnlyHint: tool.readOnly,
          // A tool adds files or records. None changes or deletes a file.
          destructiveHint: false,
          idempotentHint: tool.readOnly,
          openWorldHint: false,
        },
      },
      async (args: unknown) => toResult(await tool.execute(args)),
    );
  }
}

/**
 * An error becomes a result marked `isError`, with a message the model can
 * act on. It is not thrown: a thrown error would reach the model as a
 * protocol failure.
 */
function toResult(outcome: ToolOutcome): CallToolResult {
  if (outcome.ok) {
    return { content: [{ type: 'text', text: JSON.stringify(outcome.data, null, 2) }] };
  }
  return { content: [{ type: 'text', text: outcome.error }], isError: true };
}
