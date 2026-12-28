// Checks the built MCP server the way a client uses it: started as a process,
// through scripts/mcp-server.sh, and spoken to over standard input and output.
//
// Run with: npm run check:mcp   (after npm run build)
//
// The tests in src/ call the tools in the same process. This check covers
// what they cannot: that the built file starts, that the launcher gives it
// the key, that nothing but the protocol is written on standard output, and
// that what the server writes about its tool calls goes to standard error.
// The app is replaced by a small HTTP server that answers one route.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAIN = process.env.SMF_MCP_MAIN ?? join(ROOT, 'services/mcp/dist/main.js');
const LAUNCHER = join(ROOT, 'scripts/mcp-server.sh');

const EXPECTED_TOOLS = [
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

const OPERATOR_KEY = 'operator-key-for-the-stdio-check-000001';
const ADMIN_KEY = 'admin-key-for-the-stdio-check-0000000002';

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

const work = mkdtempSync(join(tmpdir(), 'smf-mcp-check-'));
const envFile = join(work, 'env');
writeFileSync(envFile, `API_KEY_OPERATOR=${OPERATOR_KEY}\nAPI_KEY_ADMIN=${ADMIN_KEY}\n`);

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

/** Start the server through the launcher and connect a client to it. */
async function connect(apiUrl) {
  const transport = new StdioClientTransport({
    command: 'bash',
    args: [LAUNCHER],
    env: { SMF_ENV_FILE: envFile, SMF_MCP_MAIN: MAIN, SMF_API_URL: apiUrl },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-check', version: '0.0.0' });
  // Standard error exists once the process is started, which connect does.
  const connecting = client.connect(transport);
  transport.stderr?.on('data', (chunk) => (serverLog += chunk));
  await connecting;
  return client;
}

/** What the servers wrote on standard error. */
let serverLog = '';
/** The log lines that are JSON, parsed. */
function logLines() {
  return serverLog
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
}

function textOf(result) {
  return result.content.map((c) => c.text ?? '').join('\n');
}

try {
  console.log('The server, started by scripts/mcp-server.sh, over stdio');
  const client = await connect(appUrl);
  check('connects and names itself', client.getServerVersion()?.name === 'studio-media-factory');
  check(
    'sends instructions for the model',
    (client.getInstructions() ?? '').includes('import_script'),
  );

  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  check(
    'lists the default tools',
    JSON.stringify(names) === JSON.stringify(EXPECTED_TOOLS),
    names.join(', '),
  );

  const personas = await client.callTool({ name: 'list_personas', arguments: {} });
  check(
    'calls the app over HTTP',
    !personas.isError && textOf(personas).includes('"mara"'),
    textOf(personas),
  );
  check(
    'sends the operator key from the env file',
    seenAuthorization.length > 0 && seenAuthorization.every((a) => a === `Bearer ${OPERATOR_KEY}`),
  );
  check('never sends the admin key', !seenAuthorization.some((a) => a.includes(ADMIN_KEY)));
  check('keeps the key out of the result', !textOf(personas).includes(OPERATOR_KEY));
  await client.close();

  const called = logLines().find((line) => line.msg === 'tool call');
  check(
    'writes the tool call on standard error, with its input and its result',
    called?.tool === 'list_personas' &&
      called.ok === true &&
      called.service === 'mcp' &&
      String(called.output).includes('mara'),
    serverLog,
  );
  check(
    'says it is ready on standard error',
    logLines().some((line) => String(line.msg).includes('MCP server ready')),
    serverLog,
  );

  console.log('With the app stopped');
  app.close();
  await new Promise((done) => app.once('close', done));
  const offline = await connect(appUrl);
  const refused = await offline.callTool({ name: 'list_personas', arguments: {} });
  check(
    'the tool says the app is not running',
    refused.isError === true && textOf(refused).includes('The app is not running'),
    textOf(refused),
  );
  await offline.close();
  check(
    'writes a call that answered with an error as a warning',
    logLines().some(
      (line) => line.msg === 'tool call' && line.ok === false && line.level === 'warn',
    ),
    serverLog,
  );
  check(
    'never writes a key in its log',
    !serverLog.includes(OPERATOR_KEY) && !serverLog.includes(ADMIN_KEY),
  );

  console.log('Without a key');
  const noKey = spawnSync(process.execPath, [MAIN], {
    env: { PATH: process.env.PATH ?? '' },
    input: '',
    encoding: 'utf8',
    timeout: 20_000,
  });
  check('stops with an error code', noKey.status === 1, `status ${noKey.status}`);
  check('writes nothing on standard output', noKey.stdout === '', noKey.stdout);
  check('says how to get a key', noKey.stderr.includes('setup-api-keys.sh'), noKey.stderr);
} catch (error) {
  failed += 1;
  console.error(
    `  FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
} finally {
  app.close();
  rmSync(work, { recursive: true, force: true });
}

console.log('');
if (failed > 0) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log('The MCP server works over stdio');
