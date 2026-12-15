export interface RecordedRequest {
  url: URL;
  headers: Headers;
}

/**
 * A stand-in for `fetch` that serves canned payloads by hostname and records what was asked
 * for. Anything without a route is an error, so a test can never fall through to the network.
 */
export function fakeFetch(routes: Record<string, () => Response>) {
  const requests: RecordedRequest[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push({ url, headers: new Headers(init?.headers) });
    const route = routes[url.hostname];
    if (!route) throw new Error(`No fake route for ${url.hostname}`);
    return route();
  }) as typeof fetch;
  return { fetch: fn, requests };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
