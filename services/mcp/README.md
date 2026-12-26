# @aivg/mcp

An [MCP](https://modelcontextprotocol.io) server that gives an AI assistant
the tools of Studio Media Factory. It holds no logic of its own: it offers
the tools of [`@aivg/agent-tools`](../../packages/agent-tools) over the
protocol, and each tool is a request to the API of the app.

```
the client and its model  ──MCP──▶  this server  ──HTTP──▶  the app
```

## Run it

A client starts it over stdio with one command:

```
/absolute/path/to/studio-media-factory/scripts/mcp-server.sh
```

For a client that connects to an address, start it over Streamable HTTP:

```bash
./scripts/mcp-server.sh --http    # http://127.0.0.1:3333/mcp
```

The [MCP guide](../../docs/setup/mcp-server.md) has the setup of a client,
the tools, the levels, the settings and the troubleshooting.

## What is in it

| File | What it holds |
|---|---|
| `src/main.ts` | The entry point: stdio by default, HTTP when asked |
| `src/config.ts` | The settings, read from the environment |
| `src/server.ts` | The server, built with the official MCP SDK, and the instructions it gives to the model |
| `src/tools.ts` | The translation between a tool and the protocol |
| `src/http.ts` | The HTTP transport: its key, the `Host` check, one server for each request |
| `src/call-log.ts` | The line written for each tool call |
| `check-stdio.mjs`, `check-http.mjs` | Checks of the built server, started the way a client starts it |

## What it holds, and what it does not

- The operator key of the app, never the admin key.
- Over HTTP, a key of its own that a client must send. A client is never
  given a key of the app.
- No state: nothing is kept between two requests.

See [Security](../../docs/setup/mcp-server.md#security) in the guide.

## Tests

```bash
npx vitest run services/mcp   # the tools against the real app, the HTTP transport, the settings
npm run build && npm run check:mcp   # the built server, over stdio and over HTTP
```
