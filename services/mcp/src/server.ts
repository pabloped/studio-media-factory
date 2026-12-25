import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createTools, type ApiClient, type ToolOptions } from '@aivg/agent-tools';
import { registerTools } from './tools.js';

export const SERVER_NAME = 'studio-media-factory';
export const SERVER_VERSION = '0.1.0';

/** Sent to the client when it connects, as guidance for the model. */
export const INSTRUCTIONS = [
  'Studio Media Factory makes images and narrated videos on this computer.',
  'To make a video: call list_personas and get_persona to pick a persona with a cloned voice; write the narration and the scenes yourself and save them with import_script; call start_video; then call wait_for_job again and again until the state is "succeeded" or "failed"; then call list_assets to get the video file.',
  'To make images only: call generate_image, then wait_for_job, then list_assets.',
  'Generation is slow, minutes and not seconds, so a job that is still "running" is normal.',
  'These tools cannot publish, approve a review, create a persona or change a prompt. A person does that.',
].join(' ');

/**
 * Build the server with its tools. It does not open a connection: the caller
 * connects it to a transport, stdio in production and an in-memory pair in
 * the tests.
 */
export function createServer(api: ApiClient, options: ToolOptions = {}): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );
  registerTools(server, createTools(api, options));
  return server;
}
