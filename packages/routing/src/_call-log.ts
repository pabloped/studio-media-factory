import { appendFile, mkdir, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/**
 * Path layout for the governance log file.
 *  - Default: <repo-root>/tmp/model-calls.jsonl
 *  - Override: PROMPT_LOG_DIR=/abs/path  (or relative to cwd)
 *  - Disable:  PROMPT_LOG_DIR=/dev/null
 *
 * Why repo-root: services run with different cwds (services/api, services/worker)
 * and using `process.cwd()` scatters logs across multiple `tmp/` folders, which
 * is what the operator actually saw. Resolving up to the workspace root puts
 * everything in one place.
 */
const LOG_FILENAME = 'model-calls.jsonl';

let cachedRoot: string | null | undefined;

/**
 * Walk up from `process.cwd()` looking for the first package.json that
 * declares `"workspaces"`. That's the monorepo root. Cached after first hit
 * since the answer never changes for the lifetime of the process.
 */
async function findRepoRoot(): Promise<string | null> {
  if (cachedRoot !== undefined) return cachedRoot;
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'package.json');
    try {
      const s = await stat(candidate);
      if (s.isFile()) {
        const { readFile } = await import('node:fs/promises');
        const json = JSON.parse(await readFile(candidate, 'utf8')) as { workspaces?: unknown };
        if (json.workspaces) {
          cachedRoot = dir;
          return dir;
        }
      }
    } catch {
      // ignore — keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  cachedRoot = null;
  return null;
}

async function resolveLogPath(): Promise<string | null> {
  const override = process.env['PROMPT_LOG_DIR'];
  if (override === '/dev/null') return null;
  if (override) {
    const dir = isAbsolute(override) ? override : resolve(process.cwd(), override);
    return join(dir, LOG_FILENAME);
  }
  const root = await findRepoRoot();
  if (root) return join(root, 'tmp', LOG_FILENAME);
  // Fallback: cwd/tmp. Better than nothing.
  return resolve(process.cwd(), 'tmp', LOG_FILENAME);
}

export interface ModelCallLogEntry {
  capability: string;
  vendor: string;
  model?: string;
  /** Method on the adapter that was invoked (e.g. "generateText", "synthesize"). */
  method: string;
  /** First positional arg sent to the adapter, sanitized (buffers → metadata). */
  input?: unknown;
  /** What came back from the adapter, sanitized. */
  output?: unknown;
  telemetry?: Record<string, unknown>;
  pipelineRunId?: string;
  tenantId?: string;
  personaId?: string;
  latencyMs?: number;
  error?: { name: string; message: string };
}

/**
 * Append one JSON line per external model call. Best-effort; never throws.
 * Buffers and base64 strings are replaced with metadata so the file stays
 * grep-friendly and doesn't balloon to gigabytes.
 */
export async function logModelCall(entry: ModelCallLogEntry): Promise<void> {
  const path = await resolveLogPath();
  if (!path) return;
  try {
    const line =
      JSON.stringify({ ts: new Date().toISOString(), ...entry }, replacer) + '\n';
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, line, 'utf8');
  } catch {
    // logging never breaks a render
  }
}

/**
 * JSON.stringify replacer: collapses buffers and very long base64 strings
 * to metadata. Keeps text prompts and small JSON intact.
 */
/**
 * The value as plain JSON, with binary data and very long strings replaced
 * by their size: what is safe to keep in a database column.
 */
export function sanitizeForLog(value: unknown): unknown {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value, replacer)) as unknown;
  } catch {
    return '[could not be serialized]';
  }
}

function replacer(_key: string, value: unknown): unknown {
  if (Buffer.isBuffer(value)) {
    return { _buffer: true, length: value.length };
  }
  if (
    value instanceof Uint8Array &&
    !Buffer.isBuffer(value) // already handled above; defensive
  ) {
    return { _binary: true, length: value.length };
  }
  if (typeof value === 'string' && value.length > 8192) {
    // Likely a base64 image / huge blob. Keep first 200 chars + length.
    return `${value.slice(0, 200)}…[truncated, total ${value.length} chars]`;
  }
  return value;
}

/**
 * Wrap an adapter in a Proxy that forwards every method call to the original
 * adapter, while logging the (capability, method, input, output, telemetry)
 * tuple to the governance log.
 *
 * Methods that are not interesting for governance (capabilities(), healthCheck()
 * — invoked frequently by the registry) are excluded.
 */
const SKIP_METHODS = new Set(['capabilities', 'healthCheck', 'capability', 'vendor']);

export function wrapAdapterForLogging<A extends object>(
  adapter: A,
  ctx: {
    capability: string;
    vendor: string;
    pipelineRunId?: string;
    tenantId?: string;
    personaId?: string;
  },
  /** Receives every entry as well, to keep it somewhere other than the file. */
  sink?: (entry: ModelCallLogEntry) => void,
): A {
  const record = (entry: ModelCallLogEntry): void => {
    void logModelCall(entry);
    sink?.(entry);
  };
  return new Proxy(adapter, {
    get(target, prop, receiver) {
      const original = Reflect.get(target, prop, receiver);
      if (typeof original !== 'function') return original;
      const methodName = String(prop);
      if (SKIP_METHODS.has(methodName) || methodName.startsWith('_')) return original;

      return async (...args: unknown[]) => {
        const startedAt = Date.now();
        const input = args.length === 1 ? args[0] : args.length === 0 ? undefined : args;
        try {
          const result = await (original as (...a: unknown[]) => unknown).apply(target, args);
          // Provider results are { data, telemetry } envelopes. Log the data
          // (sanitized via the replacer above) and the telemetry separately.
          const telemetry =
            result && typeof result === 'object' && 'telemetry' in result
              ? (result as { telemetry: Record<string, unknown> }).telemetry
              : undefined;
          const output =
            result && typeof result === 'object' && 'data' in result
              ? (result as { data: unknown }).data
              : result;
          const model =
            telemetry && typeof telemetry['model'] === 'string'
              ? (telemetry['model'] as string)
              : undefined;
          record({
            ...ctx,
            method: methodName,
            input,
            output,
            ...(telemetry !== undefined && { telemetry }),
            ...(model !== undefined && { model }),
            latencyMs: Date.now() - startedAt,
          });
          return result;
        } catch (error) {
          record({
            ...ctx,
            method: methodName,
            input,
            latencyMs: Date.now() - startedAt,
            error:
              error instanceof Error
                ? { name: error.name, message: error.message }
                : { name: 'Unknown', message: String(error) },
          });
          throw error;
        }
      };
    },
  }) as A;
}
