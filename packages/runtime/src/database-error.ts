/**
 * Startup fails here when Postgres cannot be reached. The message is written
 * for the person at the terminal: it says where the app tried to connect and
 * how to start the database.
 */
export class DatabaseUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DatabaseUnavailableError';
  }
}

/**
 * Codes that mean "no connection was made", from Node's network layer and
 * from the postgres client. A refused password or a missing table is another
 * kind of problem and keeps its own error.
 */
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'CONNECT_TIMEOUT',
]);

/** How deep to follow `cause` and `errors`, so a cycle cannot loop forever. */
const MAX_DEPTH = 5;

/**
 * Turn the error of the first query into a `DatabaseUnavailableError` when it
 * means Postgres could not be reached. Any other error is returned unchanged.
 */
export function explainDatabaseError(error: unknown, databaseUrl: string | undefined): unknown {
  if (!databaseUrl) return error;
  const code = findUnreachableCode(error, 0);
  if (!code) return error;
  return new DatabaseUnavailableError(
    [
      `Cannot connect to Postgres at ${describeTarget(databaseUrl)} (${code}).`,
      'Start it with infra/postgres/scripts/start.sh, then start the app again.',
      'The address comes from DATABASE_URL in .env.',
    ].join('\n'),
    { cause: error },
  );
}

/**
 * The error can be wrapped: the query builder keeps the original in `cause`,
 * and Node reports a failed `localhost` connection as one error per address
 * in `errors`.
 */
function findUnreachableCode(error: unknown, depth: number): string | undefined {
  if (depth > MAX_DEPTH || typeof error !== 'object' || error === null) return undefined;
  const { code, cause, errors } = error as { code?: unknown; cause?: unknown; errors?: unknown };
  if (typeof code === 'string' && UNREACHABLE_CODES.has(code)) return code;
  const nested = Array.isArray(errors) ? [cause, ...(errors as unknown[])] : [cause];
  for (const inner of nested) {
    const found = findUnreachableCode(inner, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Host and port only. The user name and the password never reach the message. */
function describeTarget(databaseUrl: string): string {
  try {
    const url = new URL(databaseUrl);
    if (!url.hostname) return 'the address in DATABASE_URL';
    return `${url.hostname}:${url.port || '5432'}`;
  } catch {
    return 'the address in DATABASE_URL';
  }
}
