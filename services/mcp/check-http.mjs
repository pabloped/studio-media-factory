// Checks the built MCP server over HTTP, the way a person runs it: started by
// scripts/mcp-server.sh --http, and reached by a client at its address.
//
// Run with: npm run check:mcp   (after npm run build)
//
// The tests in src/ start the HTTP server in the same process. This check
// covers what they cannot: that the built file listens, that the launcher
// gives it its key from the env file, and that it stops when asked. The app
// is replaced by a small HTTP server that answers one route.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAIN = process.env.SMF_MCP_MAIN ?? join(ROOT, 'services/mcp/dist/main.js');
const LAUNCHER = join(ROOT, 'scripts/mcp-server.sh');

const OPERATOR_KEY = 'operator-key-for-the-http-check-0000001';
const ADMIN_KEY = 'admin-key-for-the-http-check-00000000002';
const HTTP_KEY = 'mcp-http-key-for-the-http-check-00000003';

let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    console.log(`  ok    ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? `: ${detail}` : ''}`);
  }
}

if (!existsSync(MAIN)) {
  console.error(`The MCP server is not built: ${MAIN} does not exist.`);
  console.error('Build it with: npm run build');
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'smf-mcp-http-check-'));
const envFile = join(work, 'env');
writeFileSync(
  envFile,
  `API_KEY_OPERATOR=${OPERATOR_KEY}\nAPI_KEY_ADMIN=${ADMIN_KEY}\nMCP_HTTP_KEY=${HTTP_KEY}\n`,
);

// The stand-in for the app. It records the key each request came with.
const seenAuthorization = [];
const app = createServer((req, res) => {
  seenAuthorization.push(req.headers.authorization ?? '');
  if (req.url === '/api/v1/personas') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [{ id: 'p_1', handle: 'mara', displayName: 'Mara' }] }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/problem+json' });
  res.end(JSON.stringify({ detail: 'Not found' }));
});
await new Promise((done) => app.listen(0, '127.0.0.1', done));
const appUrl = `http://127.0.0.1:${app.address().port}`;

/** A port nothing listens on right now. */
async function freePort() {
  const probe = createTcpServer();
  await new Promise((done) => probe.listen(0, '127.0.0.1', done));
  const { port } = probe.address();
  await new Promise((done) => probe.close(done));
  return port;
}

/**
 * Start the server through the launcher. Resolves when it says it is ready,
 * or when it ends before that.
 */
function launch(env) {
  const child = spawn('bash', [LAUNCHER, '--http'], {
    env: { PATH: process.env.PATH ?? '', SMF_MCP_MAIN: MAIN, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { child, stdout: '', stderr: '', exitCode: null };
  child.stdout.on('data', (chunk) => (state.stdout += chunk));
  child.stderr.on('data', (chunk) => (state.stderr += chunk));
  const exited = new Promise((done) =>
    child.once('exit', (code) => {
      state.exitCode = code;
      done();
    }),
  );
  const ready = new Promise((done) => {
    const look = () => state.stderr.includes('ready at') && done();
    child.stderr.on('data', look);
  });
  const timeout = new Promise((done) => setTimeout(done, 20_000));
  return Promise.race([ready, exited, timeout]).then(() => ({ state, exited }));
}

function textOf(result) {
  return result.content.map((c) => c.text ?? '').join('\n');
}

let running;
try {
  console.log('The server, started by scripts/mcp-server.sh --http');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/mcp`;
  running = await launch({
    SMF_ENV_FILE: envFile,
    SMF_API_URL: appUrl,
    SMF_MCP_PORT: String(port),
  });
  const { state } = running;
  check('says it is ready, and where', state.stderr.includes(`ready at ${url}`), state.stderr);
  check(
    'does not print a key',
    ![OPERATOR_KEY, ADMIN_KEY, HTTP_KEY].some((k) => state.stderr.includes(k)),
  );

  const client = new Client({ name: 'http-check', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: `Bearer ${HTTP_KEY}` } },
    }),
  );
  check(
    'a client with the key connects',
    client.getServerVersion()?.name === 'studio-media-factory',
  );
  const { tools } = await client.listTools();
  check('lists the tools', tools.length === 11, `${tools.length} tools`);

  const personas = await client.callTool({ name: 'list_personas', arguments: {} });
  check(
    'calls the app',
    !personas.isError && textOf(personas).includes('"mara"'),
    textOf(personas),
  );
  check(
    'reaches the app with the operator key, not with its own',
    seenAuthorization.length > 0 && seenAuthorization.every((a) => a === `Bearer ${OPERATOR_KEY}`),
  );
  check('never sends the admin key', !seenAuthorization.some((a) => a.includes(ADMIN_KEY)));
  await client.close();

  const noKey = await fetch(url, {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json' },
  });
  check('refuses a request without the key', noKey.status === 401, `status ${noKey.status}`);
  const apiKey = await fetch(url, {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${OPERATOR_KEY}` },
  });
  check('refuses the key of the app', apiKey.status === 401, `status ${apiKey.status}`);

  const second = await launch({
    SMF_ENV_FILE: envFile,
    SMF_API_URL: appUrl,
    SMF_MCP_PORT: String(port),
  });
  check(
    'a second server on the same port stops and says why',
    second.state.exitCode === 1 && second.state.stderr.includes('already in use'),
    `exit ${second.state.exitCode}: ${second.state.stderr}`,
  );

  const lines = state.stderr
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
  const called = lines.find((line) => line.msg === 'tool call');
  check(
    'writes the tool call, with its input and its result',
    called?.tool === 'list_personas' &&
      called.ok === true &&
      String(called.output).includes('mara'),
    state.stderr,
  );
  check(
    'writes each request, with the name of the protocol request',
    lines.some(
      (line) => line.msg === 'request' && line.rpc === 'tools/call' && line.status === 200,
    ),
    state.stderr,
  );
  check(
    'writes the requests it refused',
    lines.filter((line) => line.msg === 'request' && line.status === 401).length === 2,
    state.stderr,
  );
  check(
    'never writes a key in its log',
    ![OPERATOR_KEY, ADMIN_KEY, HTTP_KEY].some((k) => state.stderr.includes(k)),
  );

  state.child.kill('SIGTERM');
  await Promise.race([running.exited, new Promise((done) => setTimeout(done, 10_000))]);
  check('stops when asked', state.exitCode === 0, `exit ${state.exitCode}`);
  check('wrote nothing on standard output', state.stdout === '', state.stdout);

  console.log('Without a key of its own');
  const oldEnv = join(work, 'old-env');
  writeFileSync(oldEnv, `API_KEY_OPERATOR=${OPERATOR_KEY}\nAPI_KEY_ADMIN=${ADMIN_KEY}\n`);
  const keyless = await launch({ SMF_ENV_FILE: oldEnv, SMF_MCP_PORT: String(port) });
  check('does not start', keyless.state.exitCode === 1, `exit ${keyless.state.exitCode}`);
  check(
    'says how to create the key',
    keyless.state.stderr.includes('setup-api-keys.sh'),
    keyless.state.stderr,
  );
} catch (error) {
  failed += 1;
  console.error(
    `  FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
} finally {
  running?.state.child.kill('SIGKILL');
  app.close();
  app.closeAllConnections();
  rmSync(work, { recursive: true, force: true });
}

console.log('');
if (failed > 0) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log('The MCP server works over HTTP');
