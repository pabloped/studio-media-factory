export type ApiErrorKind =
  | 'unreachable'
  | 'timeout'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'invalid_request'
  | 'failed';

/**
 * A request to the app that did not work. The message is written for the
 * model that called the tool and for the person reading over its shoulder: it
 * says what happened and, when there is one, what to do next.
 */
export class ApiError extends Error {
  constructor(
    public readonly kind: ApiErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  /** Address of the app, without `/api/v1`. */
  apiUrl: string;
  /** The API key sent with every request. */
  apiKey: string;
  /** Replaces the global `fetch`. Used by the tests. */
  fetch?: typeof fetch;
  /** How long one request may take. Requests only start jobs or read state. */
  timeoutMs?: number;
}

type Query = Record<string, string | undefined>;

const API_PREFIX = '/api/v1';

/**
 * The only place that talks to the app. It adds the key to every request and
 * turns every failure into an `ApiError`. The key never appears in a message.
 */
export class ApiClient {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: ApiClientOptions) {
    this.apiUrl = options.apiUrl;
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async get<T>(path: string, query?: Query): Promise<T> {
    return this.request<T>('GET', path, query);
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, undefined, body);
  }

  /** Like `get`, but a missing resource is `undefined` instead of an error. */
  async find<T>(path: string): Promise<T | undefined> {
    try {
      return await this.get<T>(path);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.kind === 'not_found') return undefined;
      throw error;
    }
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    query?: Query,
    body?: unknown,
  ): Promise<T> {
    const url = new URL(`${this.apiUrl}${API_PREFIX}${path}`);
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, value);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          accept: 'application/json',
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error: unknown) {
      if (isTimeout(error)) {
        throw new ApiError(
          'timeout',
          `The app at ${this.apiUrl} did not answer in ${Math.round(this.timeoutMs / 1000)} seconds.`,
        );
      }
      throw new ApiError(
        'unreachable',
        `The app is not running at ${this.apiUrl}. Start it with "npm run dev:all" in the repository, then try again.`,
      );
    }

    const text = await response.text();
    const parsed = parseJson(text);
    if (response.ok) return parsed as T;
    throw toApiError(response.status, parsed);
  }
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function parseJson(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The app answers errors as problem+json. Only its `detail` text is used. */
function toApiError(status: number, body: unknown): ApiError {
  const detail = readDetail(body);
  if (status === 401) {
    return new ApiError(
      'unauthorized',
      'The app refused the API key. It reads the keys when it starts: restart the app after changing .env, then start this again with the current key.',
      status,
    );
  }
  if (status === 403) {
    return new ApiError(
      'forbidden',
      `The operator key is not allowed to do this${detail ? `: ${detail}` : '.'}`,
      status,
    );
  }
  if (status === 404) {
    return new ApiError('not_found', detail ?? 'Not found.', status);
  }
  if (status >= 400 && status < 500) {
    return new ApiError(
      'invalid_request',
      detail ?? `The app did not accept the request (HTTP ${status}).`,
      status,
    );
  }
  return new ApiError(
    'failed',
    `The app failed (HTTP ${status})${detail ? `: ${detail}` : '.'} Its log has the details.`,
    status,
  );
}

function readDetail(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { detail, message, issues } = body as {
    detail?: unknown;
    message?: unknown;
    issues?: unknown;
  };
  const text =
    typeof detail === 'string' && detail !== ''
      ? detail
      : typeof message === 'string' && message !== ''
        ? message
        : undefined;
  if (text === undefined) return undefined;
  // A request the app refused names the fields that are wrong.
  const fields = Array.isArray(issues)
    ? issues
        .filter(
          (issue): issue is { path: string; message: string } =>
            typeof issue === 'object' &&
            issue !== null &&
            typeof (issue as { message?: unknown }).message === 'string',
        )
        .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
    : [];
  return fields.length > 0 ? `${text} (${fields.join('; ')})` : text;
}
