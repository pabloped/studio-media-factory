import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createTools, type AgentTool, type ApiClient, type ToolOptions } from '@aivg/agent-tools';
import { registerTools } from './tools.js';

export const SERVER_NAME = 'studio-media-factory';
export const SERVER_VERSION = '0.1.0';

/**
 * Guidance for the model, sent when the client connects. It names only the
 * tools the client was given, so it never tells the model to call one that
 * is not there.
 */
export function instructionsFor(tools: readonly AgentTool[]): string {
  const has = (name: string): boolean => tools.some((tool) => tool.name === name);
  const cannot = [
    !has('publish_video') && 'publish',
    !has('decide_review') && 'approve a review',
    !has('set_persona_voice') && 'give a persona a voice',
    'change a prompt',
    'delete anything',
  ].filter((item): item is string => typeof item === 'string');

  return [
    'Studio Media Factory makes images and narrated videos on this computer.',
    'To make a video: call list_personas and get_persona to pick a persona with a cloned voice; write the narration and the scenes yourself and save them with import_script; call start_video; then call wait_for_job again and again until the state is "succeeded" or "failed"; then call list_assets to get the video file.',
    'To make images only: call generate_image, then wait_for_job, then list_assets.',
    has('create_persona') &&
      'To make a new character: call create_persona, generate a portrait of it, and pass that image to set_persona_face.',
    has('decide_review') &&
      'A finished video waits for a review. Approve or reject one with decide_review only when you were asked to judge it.',
    has('publish_video') && 'Publish a video with publish_video after its review was approved.',
    'Generation is slow, minutes and not seconds, so a job that is still "running" is normal.',
    `These tools cannot ${joinWithOr(cannot)}. A person does that.`,
  ]
    .filter((line): line is string => typeof line === 'string')
    .join(' ');
}

function joinWithOr(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

/**
 * Build the server with its tools. It does not open a connection: the caller
 * connects it to a transport, stdio in production and an in-memory pair in
 * the tests.
 */
export function createServer(api: ApiClient, options: ToolOptions = {}): McpServer {
  const tools = createTools(api, options);
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: instructionsFor(tools) },
  );
  registerTools(server, tools);
  return server;
}
