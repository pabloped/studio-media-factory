import { request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient, type ToolOptions } from '@aivg/agent-tools';
import type { ToolCallRecord } from './call-log.js';
import { createHttpApp, isLoopback, listen, MCP_PATH } from './http.js';

// The real HTTP server, on a free port of this computer, and a real MCP
// client that connects to its address. The app is replaced by a `fetch` that
// answers one route: the tools against the real app are tested in
// server.test.ts.
const API_KEY = 'test-operator-key-0000000000000000000001';
const HTTP_KEY = 'test-mcp-http-key-00000000000000000000003';

const DEFAULT_TOOLS = [
  'list_personas',
  'get_persona',
  'generate_image',
  'import_script',
  'start_video',
  'get_job',
  'wait_for_job',
  'list_assets',
  'get_asset',
  'create_persona',
  'set_persona_face',
];

interface RawReply {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
}

const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'raw', version: '0.0.0' },
  },
});

describe('MCP server over HTTP', () => {
  const closers: Array<() => Promise<void>> = [];
  /** The Authorization header of each request the tools sent to the app. */
  let seenByApp: string[] = [];
  /** What the server wrote about the requests it answered. */
  let requestLog: Array<Record<string, unknown>> = [];
  /** What the server was told about the tool calls. */
  let toolCalls: ToolCallRecord[] = [];

  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
    seenByApp = [];
    requestLog = [];
    toolCalls = [];
  });

  /** The request log is written when the answer has gone out. Wait for it. */
  async function logged(count: number): Promise<Array<Record<string, unknown>>> {
    for (let i = 0; i < 200 && requestLog.length < count; i += 1) {
      await new Promise((done) => setTimeout(done, 5));
    }
    return requestLog;
  }

  const appFetch: typeof fetch = async (input, init) => {
    seenByApp.push(new Headers(init?.headers).get('authorization') ?? '');
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/api/v1/personas') {
      return new Response(
        JSON.stringify({ items: [{ id: 'p_1', handle: 'mara', displayName: 'Mara' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
  };

  /** Start the server on a free port. Returns the port. */
  async function start(options: ToolOptions = {}): Promise<number> {
    const api = new ApiClient({ apiUrl: 'http://app.test', apiKey: API_KEY, fetch: appFetch });
    const app = createHttpApp(api, options, { host: '127.0.0.1', key: HTTP_KEY }, (record) =>
      toolCalls.push(record),
    );
    const server = await listen(app, '127.0.0.1', 0, {
      info: (fields) => requestLog.push(fields),
    });
    closers.push(() => close(server));
    return (server.address() as AddressInfo).port;
  }

  function close(server: Server): Promise<void> {
    return new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
  }

  /** Connect a real client, the way an MCP client is configured: an address and a header. */
  async function connect(port: number, key: string | null = HTTP_KEY): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}${MCP_PATH}`),
      key === null ? {} : { requestInit: { headers: { authorization: `Bearer ${key}` } } },
    );
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(transport);
    closers.push(() => client.close());
    return client;
  }

  /** One request, written by hand, to send what a client library would not. */
  function raw(
    port: number,
    options: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
  ): Promise<RawReply> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method: options.method ?? 'POST',
          path: options.path ?? MCP_PATH,
          headers: {
            accept: 'application/json, text/event-stream',
            ...(options.body !== undefined && { 'content-type': 'application/json' }),
            ...options.headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              text: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      req.on('error', reject);
      req.end(options.body);
    });
  }

  const withKey = { authorization: `Bearer ${HTTP_KEY}` };

  describe('a client with the key', () => {
    it('connects, gets the instructions and lists the default tools', async () => {
      const client = await connect(await start());
      expect(client.getServerVersion()?.name).toBe('studio-media-factory');
      expect(client.getInstructions()).toContain('import_script');
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(DEFAULT_TOOLS);
    });

    it('calls a tool, which reaches the app with the key of the app', async () => {
      const client = await connect(await start());
      const result = await client.callTool({ name: 'list_personas', arguments: {} });
      const text = (result.content as Array<{ text?: string }>).map((c) => c.text ?? '').join('');
      expect(result.isError).not.toBe(true);
      expect(text).toContain('"mara"');
      expect(seenByApp).toEqual([`Bearer ${API_KEY}`]);
      expect(text).not.toContain(API_KEY);
      expect(text).not.toContain(HTTP_KEY);
    });

    it('is offered the tools of the level the server was started with', async () => {
      const client = await connect(await start({ level: 'publish' }));
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toContain('decide_review');
      expect(names).toContain('publish_video');
    });

    it('keeps nothing between requests, so several clients work at once', async () => {
      const port = await start();
      const clients = await Promise.all([connect(port), connect(port), connect(port)]);
      const lists = await Promise.all(clients.map((client) => client.listTools()));
      for (const list of lists) expect(list.tools).toHaveLength(DEFAULT_TOOLS.length);
      const calls = await Promise.all(
        clients.map((client) => client.callTool({ name: 'list_personas', arguments: {} })),
      );
      for (const call of calls) expect(call.isError).not.toBe(true);
    });
  });

  describe('a request without the key', () => {
    it.each([
      ['no Authorization header', {}],
      ['a wrong key of the same length', { authorization: `Bearer ${HTTP_KEY.slice(0, -1)}9` }],
      ['a short key', { authorization: 'Bearer short' }],
      ['an empty key', { authorization: 'Bearer ' }],
      ['the key of the app', { authorization: `Bearer ${API_KEY}` }],
      ['the key without the Bearer scheme', { authorization: HTTP_KEY }],
      ['another scheme', { authorization: `Basic ${HTTP_KEY}` }],
    ])('is refused: %s', async (_name, headers) => {
      const reply = await raw(await start(), { headers, body: INITIALIZE });
      expect(reply.status).toBe(401);
      expect(reply.headers['www-authenticate']).toBe('Bearer realm="studio-media-factory"');
      expect(JSON.parse(reply.text)).toMatchObject({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001 },
      });
      expect(reply.text).toContain('MCP_HTTP_KEY');
      expect(reply.text).not.toContain(HTTP_KEY);
      expect(reply.text).not.toContain(API_KEY);
      expect(seenByApp).toEqual([]);
    });

    it('is refused when the key is in the address instead of the header', async () => {
      const reply = await raw(await start(), {
        path: `${MCP_PATH}?key=${HTTP_KEY}`,
        body: INITIALIZE,
      });
      expect(reply.status).toBe(401);
    });

    it('is refused for every method, before anything else is said', async () => {
      const port = await start();
      for (const method of ['GET', 'DELETE', 'PUT']) {
        expect((await raw(port, { method })).status).toBe(401);
      }
    });

    it('makes a real client fail to connect', async () => {
      const port = await start();
      await expect(connect(port, null)).rejects.toThrow();
      await expect(connect(port, API_KEY)).rejects.toThrow();
    });
  });

  describe('what the server answers on', () => {
    it('accepts a request written by hand, with the key', async () => {
      const reply = await raw(await start(), { headers: withKey, body: INITIALIZE });
      expect(reply.status).toBe(200);
      expect(reply.text).toContain('studio-media-factory');
      // Stateless: the server hands out no session.
      expect(reply.headers['mcp-session-id']).toBeUndefined();
    });

    it.each(['GET', 'DELETE'])('answers %s with 405: there are no sessions', async (method) => {
      const reply = await raw(await start(), { method, headers: withKey });
      expect(reply.status).toBe(405);
      expect(reply.headers.allow).toBe('POST');
      expect(JSON.parse(reply.text)).toMatchObject({ jsonrpc: '2.0', id: null });
    });

    it('answers another path with 404, as JSON', async () => {
      const reply = await raw(await start(), { method: 'GET', path: '/', headers: withKey });
      expect(reply.status).toBe(404);
      expect(JSON.parse(reply.text)).toMatchObject({ jsonrpc: '2.0', id: null });
      expect(reply.text).toContain(MCP_PATH);
    });

    it('answers a body that is not JSON with 400, as JSON and without a stack', async () => {
      const reply = await raw(await start(), { headers: withKey, body: '{not json' });
      expect(reply.status).toBe(400);
      expect(JSON.parse(reply.text)).toMatchObject({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700 },
      });
      expect(reply.text).not.toContain('<html');
      expect(reply.text).not.toContain('node_modules');
    });

    it('answers a body that is too large with 413', async () => {
      const reply = await raw(await start(), {
        headers: withKey,
        body: JSON.stringify({ padding: 'x'.repeat(200_000) }),
      });
      expect(reply.status).toBe(413);
      expect(JSON.parse(reply.text)).toMatchObject({ jsonrpc: '2.0', id: null });
    });

    it('does not say which software it runs on', async () => {
      const reply = await raw(await start(), { headers: withKey, body: INITIALIZE });
      expect(reply.headers['x-powered-by']).toBeUndefined();
    });
  });

  describe('a request that names another machine in its Host header', () => {
    // A web page can make a browser send requests to 127.0.0.1 through a DNS
    // name of its own. The Host header then carries that name.
    it.each(['evil.example', 'evil.example:3333', '192.168.1.10'])(
      'is refused, also with the right key: %s',
      async (host) => {
        const reply = await raw(await start(), {
          headers: { ...withKey, host },
          body: INITIALIZE,
        });
        expect(reply.status).toBe(403);
        expect(seenByApp).toEqual([]);
      },
    );

    it.each(['localhost', 'localhost:4000', '127.0.0.1', '[::1]:3333'])(
      'is accepted for a name of this computer: %s',
      async (host) => {
        const reply = await raw(await start(), {
          headers: { ...withKey, host },
          body: INITIALIZE,
        });
        expect(reply.status).toBe(200);
      },
    );
  });

  describe('what the server writes about its requests', () => {
    it('writes each request of the protocol, with its name, status and time', async () => {
      const client = await connect(await start());
      await client.listTools();
      await client.callTool({ name: 'list_personas', arguments: {} });
      const lines = await logged(4);
      expect(lines.map((line) => line.rpc)).toEqual(
        expect.arrayContaining(['initialize', 'tools/list', 'tools/call']),
      );
      // The client also asks for a stream, which a stateless server refuses.
      for (const line of lines.filter((entry) => entry.rpc !== undefined)) {
        // A notification asks for no answer: the protocol says 202 for it.
        const notification = String(line.rpc).startsWith('notifications/');
        expect(line).toMatchObject({
          method: 'POST',
          path: MCP_PATH,
          status: notification ? 202 : 200,
        });
        expect(typeof line.durationMs).toBe('number');
      }
      expect(lines.find((line) => line.rpc === 'tools/call')?.status).toBe(200);
    });

    it('is told about a tool call: the tool, its input and what it answered', async () => {
      const client = await connect(await start());
      await client.callTool({ name: 'list_personas', arguments: {} });
      await client.callTool({ name: 'get_persona', arguments: { handle: 'nobody' } });
      expect(toolCalls).toHaveLength(2);
      expect(toolCalls[0]).toMatchObject({ tool: 'list_personas', input: {}, ok: true });
      expect(toolCalls[0]?.output).toContain('"mara"');
      expect(toolCalls[1]).toMatchObject({
        tool: 'get_persona',
        input: { handle: 'nobody' },
        ok: false,
      });
      expect(toolCalls[1]?.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('writes a request it refused, and the reason is in the status', async () => {
      const port = await start();
      await raw(port, { body: INITIALIZE });
      await raw(port, { headers: { ...withKey, host: 'evil.example' }, body: INITIALIZE });
      await raw(port, { method: 'GET', headers: withKey });
      const lines = await logged(3);
      expect(lines.map((line) => line.status)).toEqual([401, 403, 405]);
      expect(toolCalls).toEqual([]);
    });

    it('never writes a key, wherever the request put it', async () => {
      const port = await start();
      const client = await connect(port);
      await client.callTool({ name: 'list_personas', arguments: {} });
      await raw(port, { path: `${MCP_PATH}?key=${HTTP_KEY}&api=${API_KEY}`, body: INITIALIZE });
      await raw(port, { headers: { authorization: `Bearer ${API_KEY}` }, body: INITIALIZE });
      const written = JSON.stringify([await logged(5), toolCalls]);
      expect(written).not.toContain(HTTP_KEY);
      expect(written).not.toContain(API_KEY);
      expect(requestLog.every((line) => line.path === MCP_PATH)).toBe(true);
    });
  });

  describe('listen', () => {
    it('says which setting to change when the port is taken', async () => {
      const port = await start();
      const api = new ApiClient({ apiUrl: 'http://app.test', apiKey: API_KEY, fetch: appFetch });
      const second = createHttpApp(api, {}, { host: '127.0.0.1', key: HTTP_KEY });
      await expect(listen(second, '127.0.0.1', port)).rejects.toThrow(
        new RegExp(`Port ${port} is already in use.*SMF_MCP_PORT`),
      );
    });
  });

  describe('isLoopback', () => {
    it.each(['127.0.0.1', 'localhost', '::1'])('%s is this computer', (host) => {
      expect(isLoopback(host)).toBe(true);
    });
    it.each(['0.0.0.0', '::', '192.168.1.10', 'studio.example'])('%s is not', (host) => {
      expect(isLoopback(host)).toBe(false);
    });
  });
});
