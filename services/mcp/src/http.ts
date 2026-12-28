import { createHash, timingSafeEqual } from 'node:crypto';
import {
  createServer as createNodeServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ApiClient, ToolOptions } from '@aivg/agent-tools';
import type { CallLogger, ToolCallListener } from './call-log.js';
import type { McpHttpConfig } from './config.js';
import { createServer, SERVER_NAME } from './server.js';

/** The one path the server answers on. */
export const MCP_PATH = '/mcp';

type HttpApp = ReturnType<typeof createMcpExpressApp>;

const BEARER = /^Bearer\s+(\S+)\s*$/i;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/** True when only programs on this computer can reach the address. */
export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host);
}

/** A JSON-RPC error with no request to answer to, as the protocol asks. */
function rpcError(code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', error: { code, message }, id: null };
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * The MCP server over Streamable HTTP, the transport of the protocol for a
 * client that connects to an address instead of starting a process.
 *
 * - It is stateless: each request gets a server and a transport of its own,
 *   and nothing is kept between two requests. The tools keep nothing either:
 *   what they know is in the app.
 * - Every request must carry `Authorization: Bearer <key>`, the key of this
 *   server. The keys are compared in constant time.
 * - When it listens on this computer only, a request whose `Host` header
 *   names another machine is refused. That stops a web page from reaching
 *   the server through a DNS name that points at 127.0.0.1.
 */
export function createHttpApp(
  api: ApiClient,
  options: ToolOptions,
  http: Pick<McpHttpConfig, 'host' | 'key'>,
  onToolCall?: ToolCallListener,
): HttpApp {
  // Refuses a foreign Host header and parses the JSON body.
  const app = createMcpExpressApp({ host: http.host });
  app.disable('x-powered-by');
  const expected = digest(http.key);

  app.use(MCP_PATH, (req, res, next) => {
    const sent = BEARER.exec(req.headers.authorization ?? '')?.[1];
    if (sent === undefined || !timingSafeEqual(digest(sent), expected)) {
      res
        .status(401)
        .set('WWW-Authenticate', `Bearer realm="${SERVER_NAME}"`)
        .json(
          rpcError(
            -32001,
            'Unauthorized. Send the key of the MCP server as "Authorization: Bearer <key>". It is MCP_HTTP_KEY in .env.',
          ),
        );
      return;
    }
    next();
  });

  app.post(MCP_PATH, async (req, res) => {
    const server = createServer(api, options, onToolCall);
    // No session id generator: the transport is stateless.
    const transport = new StreamableHTTPServerTransport();
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json(rpcError(-32603, 'Internal server error'));
    }
  });

  // Without sessions there is no stream to open and nothing to end.
  app.all(MCP_PATH, (_req, res) => {
    res.status(405).set('Allow', 'POST').json(rpcError(-32000, 'Method not allowed.'));
  });

  app.use((_req, res) => {
    res.status(404).json(rpcError(-32000, `Not found. The server answers on ${MCP_PATH}.`));
  });

  // A body that is not JSON, or is too large. Express would answer with a
  // page of HTML.
  app.use(
    (
      error: { status?: number; type?: string },
      _req: unknown,
      res: Parameters<Parameters<HttpApp['get']>[1]>[1],
      _next: unknown,
    ) => {
      const tooLarge = error.type === 'entity.too.large';
      res
        .status(tooLarge ? 413 : 400)
        .json(
          rpcError(-32700, tooLarge ? 'The request is too large.' : 'The body is not valid JSON.'),
        );
    },
  );

  return app;
}

/**
 * Writes one line for each request when it has been answered, also for one
 * that was refused: the method, the path, the status and the time it took,
 * as the app does for its own requests. For a request of the protocol it adds
 * which one, for example `tools/call`.
 *
 * The path is written without what follows a `?`, and no header is written,
 * so a key sent in either place does not reach the log.
 */
function logRequests(app: HttpApp, logger: Pick<CallLogger, 'info'>) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const startedAt = performance.now();
    // Read now: Express rewrites `url` while a request is being routed.
    const path = (req.url ?? '').split('?')[0];
    res.once('finish', () => {
      // Set by the JSON parser, when the request got that far.
      const rpc = (req as { body?: { method?: unknown } }).body?.method;
      logger.info(
        {
          method: req.method,
          path,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - startedAt),
          ...(typeof rpc === 'string' && { rpc }),
        },
        'request',
      );
    });
    app(req, res);
  };
}

/** Start listening. Rejects with a message for a person when it cannot. */
export function listen(
  app: HttpApp,
  host: string,
  port: number,
  logger?: Pick<CallLogger, 'info'>,
): Promise<HttpServer> {
  return new Promise((resolve, reject) => {
    const server = createNodeServer(logger ? logRequests(app, logger) : app).listen(port, host);
    server.once('listening', () => resolve(server));
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        new Error(
          error.code === 'EADDRINUSE'
            ? `Port ${port} is already in use on ${host}. Choose another one with SMF_MCP_PORT.`
            : `The MCP server could not listen on ${host}:${port}: ${error.message}`,
        ),
      );
    });
  });
}
