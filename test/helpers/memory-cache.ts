import type { ResponseCache } from '../../src/worker/api';

/** An in-memory stand-in for the Workers Cache API that records which keys were used. */
export function memoryCache() {
  const entries = new Map<string, { body: string; headers: Headers }>();
  const hits: string[] = [];
  const cache: ResponseCache = {
    async match(request: RequestInfo | URL) {
      const key = request instanceof Request ? request.url : String(request);
      const entry = entries.get(key);
      if (!entry) return undefined;
      hits.push(key);
      return new Response(entry.body, { headers: entry.headers });
    },
    async put(request: RequestInfo | URL, response: Response) {
      const key = request instanceof Request ? request.url : String(request);
      entries.set(key, { body: await response.text(), headers: new Headers(response.headers) });
    },
  };
  return { cache, entries, hits };
}
