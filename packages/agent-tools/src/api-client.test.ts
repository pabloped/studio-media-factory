import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './api-client.js';

const KEY = 'test-operator-key-0000000000000000000001';

function clientWith(
  respond: (url: URL, init: RequestInit) => Response | Promise<Response> | never,
  timeoutMs?: number,
) {
  const fetchStub = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
    respond(new URL(String(input)), init ?? {}),
  );
  const client = new ApiClient({
    apiUrl: 'http://localhost:3000',
    apiKey: KEY,
    fetch: fetchStub as unknown as typeof fetch,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
  return { client, fetchStub };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('ApiClient', () => {
  it('sends a GET with the key and the query, under /api/v1', async () => {
    const { client, fetchStub } = clientWith(() => json(200, { items: [] }));
    const result = await client.get('/assets', { pipelineRunId: 'r 1', type: undefined });

    expect(result).toEqual({ items: [] });
    const [url, init] = fetchStub.mock.calls[0]!;
    expect(String(url)).toBe('http://localhost:3000/api/v1/assets?pipelineRunId=r+1');
    expect(init).toMatchObject({ method: 'GET' });
    expect((init!.headers as Record<string, string>)['authorization']).toBe(`Bearer ${KEY}`);
    expect(init!.headers).not.toHaveProperty('content-type');
    expect(init!.body).toBeUndefined();
  });

  it('sends a POST with a JSON body', async () => {
    const { client, fetchStub } = clientWith(() => json(202, { pipelineRunId: 'r_1' }));
    await client.post('/assets/image', { personaId: 'p_1', prompt: 'x' });
    const init = fetchStub.mock.calls[0]![1]!;
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"personaId":"p_1","prompt":"x"}');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('sends a POST without a body when there is nothing to send', async () => {
    const { client, fetchStub } = clientWith(() => json(200, { status: 'approved' }));
    await client.post('/scripts/s_1/approve');
    expect(fetchStub.mock.calls[0]![1]!.body).toBeUndefined();
  });

  it('returns nothing for an empty answer', async () => {
    const { client } = clientWith(() => new Response(null, { status: 204 }));
    expect(await client.post('/x')).toBeUndefined();
  });

  it.each([
    [401, 'unauthorized', 'refused the API key'],
    [403, 'forbidden', 'not allowed to do this: Requires one of roles: admin'],
    [404, 'not_found', 'Requires one of roles: admin'],
    [400, 'invalid_request', 'Requires one of roles: admin'],
    [422, 'invalid_request', 'Requires one of roles: admin'],
    [500, 'failed', 'The app failed (HTTP 500)'],
    [503, 'failed', 'The app failed (HTTP 503)'],
  ] as const)('turns HTTP %i into an error of the kind %s', async (status, kind, text) => {
    const { client } = clientWith(() => json(status, { detail: 'Requires one of roles: admin' }));
    const error = await client.get('/audit').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind, status });
    expect((error as ApiError).message).toContain(text);
  });

  it('tells which fields the app found wrong', async () => {
    const { client } = clientWith(() =>
      json(400, {
        detail: 'Invalid request',
        issues: [
          { path: 'ideaSummary', message: 'Invalid input: expected string, received undefined' },
          {
            path: 'structure.shots.0.imagePrompt',
            message: 'Too small: expected string to have >=1 characters',
          },
          { path: '', message: 'referenceRoles must have the same length' },
        ],
      }),
    );
    const error = (await client.post('/scripts/import', {}).catch((e: unknown) => e)) as ApiError;
    expect(error.message).toBe(
      'Invalid request (ideaSummary: Invalid input: expected string, received undefined; structure.shots.0.imagePrompt: Too small: expected string to have >=1 characters; referenceRoles must have the same length)',
    );
  });

  it('has a message even when the app answers an error without a body', async () => {
    for (const status of [400, 404, 500]) {
      const { client } = clientWith(() => new Response('', { status }));
      const error = (await client.get('/x').catch((e: unknown) => e)) as ApiError;
      expect(error.message.length, String(status)).toBeGreaterThan(5);
    }
    const { client } = clientWith(() => new Response('<html>Bad Gateway</html>', { status: 502 }));
    await expect(client.get('/x')).rejects.toMatchObject({ kind: 'failed', status: 502 });
  });

  it('says the app is not running when the connection fails', async () => {
    const { client } = clientWith(() => {
      throw new TypeError('fetch failed');
    });
    const error = (await client.get('/personas').catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ kind: 'unreachable' });
    expect(error.message).toContain('The app is not running at http://localhost:3000');
    expect(error.message).toContain('npm run dev:all');
  });

  it('says the app did not answer in time', async () => {
    const { client } = clientWith(() => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    }, 4_000);
    const error = (await client.get('/personas').catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ kind: 'timeout' });
    expect(error.message).toContain('4 seconds');
  });

  it('never puts the key in an error', async () => {
    const outcomes = [
      () => json(401, { detail: 'Missing or invalid API key' }),
      () => json(500, { detail: 'boom' }),
      () => {
        throw new TypeError('fetch failed');
      },
    ];
    for (const respond of outcomes) {
      const { client } = clientWith(respond);
      const error = (await client.get('/personas').catch((e: unknown) => e)) as ApiError;
      expect(error.message).not.toContain(KEY);
    }
  });

  it('finds a resource, or nothing when it does not exist', async () => {
    const found = clientWith(() => json(200, { id: 'vp_1' }));
    expect(await found.client.find('/personas/p_1/voice-profile')).toEqual({ id: 'vp_1' });

    const missing = clientWith(() => json(404, { detail: 'No voice profile' }));
    expect(await missing.client.find('/personas/p_1/voice-profile')).toBeUndefined();

    const broken = clientWith(() => json(500, { detail: 'boom' }));
    await expect(broken.client.find('/personas/p_1/voice-profile')).rejects.toMatchObject({
      kind: 'failed',
    });
  });
});
