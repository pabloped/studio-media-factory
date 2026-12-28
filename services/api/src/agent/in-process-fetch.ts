import type { FastifyInstance } from 'fastify';

/** These answers have no body, and a `Response` refuses to be given one. */
const NO_BODY = new Set([204, 205, 304]);

/**
 * A `fetch` that answers from the routes of this app, without opening a
 * connection. The request still goes through every hook: the key is checked,
 * the role is checked, the body is validated and the action is audited, as
 * for a request that comes from outside.
 */
export function inProcessFetch(app: FastifyInstance): typeof fetch {
  return async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const response = await app.inject({
      method: (init?.method ?? 'GET') as 'GET' | 'POST',
      url: `${url.pathname}${url.search}`,
      headers,
      ...(typeof init?.body === 'string' && { payload: init.body }),
    });
    const responseHeaders = new Headers();
    for (const [name, value] of Object.entries(response.headers)) {
      if (value !== undefined) responseHeaders.set(name, String(value));
    }
    return new Response(NO_BODY.has(response.statusCode) ? null : response.body, {
      status: response.statusCode,
      headers: responseHeaders,
    });
  };
}
