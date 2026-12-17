import { BOARDS, getBoard, type Board } from '../shared/boards';
import { listRecentCalls, readFeedStatus, weeklySummary } from './db';
import type { Env } from './env';
import { ingestPayload } from './ingest';
import { getAdapter } from './sources';
import { toFeedStatus } from './status';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 250;

function json(body: unknown, init: ResponseInit & { maxAge?: number } = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Cache-Control', init.maxAge ? `public, max-age=${init.maxAge}` : 'no-store');
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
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

export async function handleApi(request: Request, env: Env, now = new Date()): Promise<Response> {
  const url = new URL(request.url);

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
      const [calls, feed] = await Promise.all([
        listRecentCalls(env.DB, board.id, limit),
        status(env, board, now),
      ]);
      return json({ board: board.id, status: feed, calls }, { maxAge: 15 });
    }
    case 'summary':
      return json(await weeklySummary(env.DB, board.id, now), { maxAge: 300 });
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
