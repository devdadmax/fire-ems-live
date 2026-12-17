import { BOARDS, getBoard, type Board } from '../shared/boards';
import type { Call, FeedStatus } from '../shared/types';
import {
  listRecentCalls,
  readFeedStatus,
  readStoredSummary,
  weeklySummary,
  type StoredFeedStatus,
} from './db';
import type { Env } from './env';
import { ingestPayload } from './ingest';
import { getAdapter } from './sources';
import { toFeedStatus } from './status';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 250;
/**
 * How long the edge keeps a call list. Entries are keyed by when the board's calls last changed,
 * so a new call is visible at once; this only bounds how long unused entries linger.
 */
const CACHE_TTL_SECONDS = 600;

/** The parts of the Workers Cache API the handler uses. */
export type ResponseCache = Pick<Cache, 'match' | 'put'>;

export interface ApiOptions {
  now?: Date;
  /** Edge cache for D1-backed results. Without one, every request queries D1. */
  cache?: ResponseCache;
  waitUntil?: (promise: Promise<unknown>) => void;
}

/**
 * Sent with every API response. The API is for this site's own pages: no CORS headers, so other
 * sites cannot build on it from the browser and spend the shared request allowance.
 */
export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function json(body: unknown, init: ResponseInit & { maxAge?: number } = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', init.maxAge ? `public, max-age=${init.maxAge}` : 'no-store');
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) headers.set(name, value);
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

/**
 * Applies the per-client rate limit for this route. Cloudflare always sets CF-Connecting-IP in
 * production; it is only missing in local development and tests, which are not limited.
 */
async function overLimit(request: Request, env: Env, live: boolean): Promise<boolean> {
  const client = request.headers.get('CF-Connecting-IP');
  const limiter = live ? env.LIVE_LIMITER : env.API_LIMITER;
  if (!client || !limiter) return false;
  const { success } = await limiter.limit({ key: client });
  return !success;
}

function notFound(message = 'Not found'): Response {
  return json({ error: message }, { status: 404 });
}

function boardSummary(board: Board) {
  return {
    id: board.id,
    city: board.city,
    region: board.region,
    agency: board.agency,
    dataset: board.dataset,
    pollIntervalMinutes: board.pollIntervalMinutes,
    staleAfterMinutes: board.staleAfterMinutes,
  };
}

async function status(env: Env, board: Board, now: Date) {
  return toFeedStatus(board, await readFeedStatus(env.DB, board.id), now);
}

/**
 * Returns `compute()`'s result, from the edge cache when this exact version is already there.
 * The key carries the data version, so stale entries are never served for newer data and query
 * strings cannot be used to force a fresh D1 read.
 */
async function cached<T>(
  options: ApiOptions,
  origin: string,
  key: string,
  compute: () => Promise<T>,
): Promise<T> {
  const cache = options.cache;
  if (!cache) return compute();
  const url = `${origin}/__cache/v1/${key}`;
  const hit = await cache.match(url);
  if (hit) return hit.json<T>();
  const value = await compute();
  const put = cache.put(
    url,
    new Response(JSON.stringify(value), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
      },
    }),
  );
  if (options.waitUntil) options.waitUntil(put);
  else await put;
  return value;
}

function dataVersion(stored: StoredFeedStatus): string {
  return encodeURIComponent(stored.callsChangedAt ?? 'none');
}

function parseLimit(value: string | null): number {
  const n = Number(value ?? DEFAULT_LIMIT);
  if (!Number.isInteger(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

const BOARD_ROUTE = /^\/api\/boards\/(?<board>[a-z0-9-]+)(?:\/(?<view>calls|summary|live))?\/?$/;
const DEV_INGEST_ROUTE = /^\/__dev\/boards\/(?<board>[a-z0-9-]+)\/ingest\/?$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Dev routes need the e2e environment's flag and a loopback host, so neither a stray variable
 * nor a misrouted production request can reach them.
 */
export function devRoutesEnabled(env: Env, url: URL): boolean {
  return env.DEV_ROUTES === 'true' && LOOPBACK_HOSTS.has(url.hostname);
}

export async function handleApi(
  request: Request,
  env: Env,
  options: ApiOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const now = options.now ?? new Date();

  const dev = DEV_INGEST_ROUTE.exec(url.pathname);
  if (dev) {
    if (!devRoutesEnabled(env, url)) return notFound();
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 });
    const adapter = getAdapter(dev.groups?.['board'] ?? '');
    if (!adapter) return notFound('Unknown board');
    const report = await ingestPayload(env, adapter, await request.json(), now);
    return json(report, { status: report.ok ? 200 : 422 });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'Method not allowed' }, { status: 405 });
  }

  const live = /\/live\/?$/.test(url.pathname);
  if (await overLimit(request, env, live)) {
    return json(
      { error: 'Too many requests. Try again in a minute.' },
      { status: 429, headers: { 'Retry-After': '60' } },
    );
  }

  if (url.pathname === '/api/boards' || url.pathname === '/api/boards/') {
    const boards = await Promise.all(
      BOARDS.map(async (board) => ({
        ...boardSummary(board),
        status: await status(env, board, now),
      })),
    );
    return json({ boards }, { maxAge: 15 });
  }

  const match = BOARD_ROUTE.exec(url.pathname);
  if (!match) return notFound();
  const board = getBoard(match.groups?.['board'] ?? '');
  if (!board) return notFound('Unknown board');

  switch (match.groups?.['view']) {
    case undefined:
      return json(
        { ...boardSummary(board), status: await status(env, board, now) },
        { maxAge: 15 },
      );
    case 'calls': {
      const limit = parseLimit(url.searchParams.get('limit'));
      const stored = await readFeedStatus(env.DB, board.id);
      // Always the full page, cached once per data version, then trimmed to the requested size.
      const calls = await cached<Call[]>(
        options,
        url.origin,
        `${board.id}/calls/${MAX_LIMIT}/${dataVersion(stored)}`,
        () => listRecentCalls(env.DB, board.id, MAX_LIMIT),
      );
      const feed: FeedStatus = toFeedStatus(board, stored, now);
      return json({ board: board.id, status: feed, calls: calls.slice(0, limit) }, { maxAge: 15 });
    }
    case 'summary': {
      // Kept up to date by ingest; computed on the spot only before the first one has run.
      const stored = await readStoredSummary(env.DB, board.id);
      return json(stored?.summary ?? (await weeklySummary(env.DB, board.id, now)), {
        maxAge: 300,
      });
    }
    case 'live': {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'Expected a WebSocket upgrade' }, { status: 426 });
      }
      const hub = env.BOARD_HUB.get(env.BOARD_HUB.idFromName(board.id));
      return hub.fetch(request);
    }
    default:
      return notFound();
  }
}
