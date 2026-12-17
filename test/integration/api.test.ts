import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Call, FeedStatus, WeeklySummary } from '../../src/shared/types';
import { API_SECURITY_HEADERS, handleApi } from '../../src/worker/api';
import { listRecentCalls } from '../../src/worker/db';
import { ingestPayload } from '../../src/worker/ingest';
import { sanFranciscoAdapter } from '../../src/worker/sources/san-francisco';
import { seattleAdapter } from '../../src/worker/sources/seattle';
import sfFixture from '../fixtures/san-francisco-fire.json';
import seattleFixture from '../fixtures/seattle-fire.json';
import { clearDatabase, countCalls } from '../helpers/db';

const newestLocal = (seattleFixture as { datetime: string }[])
  .map((r) => r.datetime)
  .sort()
  .at(-1)!;
const now = new Date(Date.parse(`${newestLocal.slice(0, 19)}-08:00`) + 10 * 60_000);

function get(path: string, init?: RequestInit) {
  return exports.default.fetch(`https://fire-ems-live.test${path}`, init);
}

beforeEach(async () => {
  await clearDatabase();
  await ingestPayload(env, seattleAdapter, seattleFixture, now);
  await ingestPayload(env, sanFranciscoAdapter, sfFixture, now);
});

describe('GET /api/boards', () => {
  it('lists every board with its feed status and attribution', async () => {
    const response = await get('/api/boards');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=15');
    const body = await response.json<{
      boards: { id: string; status: FeedStatus; dataset: { license: string } }[];
    }>();
    expect(body.boards.map((b) => b.id)).toEqual(['seattle-fire', 'san-francisco-fire']);
    for (const board of body.boards) {
      expect(board.dataset.license).toBeTruthy();
      expect(['ok', 'late', 'failing', 'pending']).toContain(board.status.state);
    }
  });
});

describe('GET /api/boards/:id/calls', () => {
  it('returns the newest calls first', async () => {
    const response = await get('/api/boards/seattle-fire/calls?limit=5');
    const body = await response.json<{ calls: Call[]; status: FeedStatus }>();
    expect(body.calls).toHaveLength(5);
    const times = body.calls.map((c) => c.receivedAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(body.status.board).toBe('seattle-fire');
  });

  it('caps the page size', async () => {
    const body = await (
      await get('/api/boards/seattle-fire/calls?limit=100000')
    ).json<{
      calls: Call[];
    }>();
    expect(body.calls.length).toBe(Math.min(250, await countCalls('seattle-fire')));
  });

  it('falls back to the default for a nonsense limit', async () => {
    const body = await (
      await get('/api/boards/seattle-fire/calls?limit=abc')
    ).json<{
      calls: Call[];
    }>();
    expect(body.calls).toHaveLength(100);
  });

  it('404s for an unknown board', async () => {
    expect((await get('/api/boards/gotham-fire/calls')).status).toBe(404);
  });
});

describe('GET /api/boards/:id/summary', () => {
  it('matches the same figures counted call by call', async () => {
    for (const board of ['seattle-fire', 'san-francisco-fire']) {
      const summary = await (await get(`/api/boards/${board}/summary`)).json<WeeklySummary>();
      const stored = (await listRecentCalls(env.DB, board, 10_000)).filter(
        (c) => c.receivedAt >= summary.from && c.receivedAt < summary.to,
      );
      const tally = (key: (c: Call) => string) => {
        const counts = new Map<string, number>();
        for (const c of stored) counts.set(key(c), (counts.get(key(c)) ?? 0) + 1);
        return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      };
      const byHour = Array.from({ length: 24 }, () => 0);
      for (const c of stored) byHour[Number(c.receivedLocal.slice(11, 13))]!++;

      expect(summary.totalCalls).toBe(stored.length);
      expect(summary.byHour).toEqual(byHour);
      expect(summary.byCategory).toEqual(
        tally((c) => c.category).map(([category, count]) => ({ category, count })),
      );
      expect(summary.topTypes.map((t) => [t.rawType, t.count])).toEqual(
        tally((c) => c.rawType).slice(0, 10),
      );
      expect(summary.earliestCallAt).toBe(stored.map((c) => c.receivedAt).sort()[0]);
    }
  });

  it('adds up to the same total by hour and by category', async () => {
    const summary = await (await get('/api/boards/seattle-fire/summary')).json<WeeklySummary>();
    expect(summary.totalCalls).toBe(await countCalls('seattle-fire'));
    expect(summary.byHour).toHaveLength(24);
    expect(summary.byHour.reduce((a, b) => a + b, 0)).toBe(summary.totalCalls);
    expect(summary.topTypes[0]?.count).toBeGreaterThan(0);
    expect(Date.parse(summary.to) - Date.parse(summary.from)).toBe(7 * 24 * 3_600_000);
    // The fixture holds one day of calls, so the week is only partly covered.
    expect(Date.parse(summary.earliestCallAt!)).toBeGreaterThan(Date.parse(summary.from));
  });

  it('is empty but well-formed for a board with no calls', async () => {
    await clearDatabase();
    const response = await handleApi(
      new Request('https://fire-ems-live.test/api/boards/seattle-fire/summary'),
      env,
      { now },
    );
    const summary = await response.json<WeeklySummary>();
    expect(summary).toMatchObject({
      totalCalls: 0,
      earliestCallAt: null,
      byCategory: [],
      topTypes: [],
    });
    expect(summary.to).toBe(now.toISOString());
  });
});

describe('routing', () => {
  it('requires a WebSocket upgrade for the live endpoint', async () => {
    expect((await get('/api/boards/seattle-fire/live')).status).toBe(426);
  });

  it('hides the dev ingest route unless explicitly enabled', async () => {
    const response = await get('/__dev/boards/seattle-fire/ingest', {
      method: 'POST',
      body: '[]',
    });
    expect(response.status).toBe(404);
  });

  it('refuses the dev ingest route on a public host even when the flag is set', async () => {
    const response = await handleApi(
      new Request('https://fire.hardenwallace.dev/__dev/boards/seattle-fire/ingest', {
        method: 'POST',
        body: '[]',
      }),
      { ...env, DEV_ROUTES: 'true' },
      { now },
    );
    expect(response.status).toBe(404);
  });

  it('accepts fixture ingestion on the dev route when enabled', async () => {
    await clearDatabase();
    const response = await handleApi(
      new Request('http://127.0.0.1:8811/__dev/boards/seattle-fire/ingest', {
        method: 'POST',
        body: JSON.stringify(seattleFixture.slice(0, 3)),
      }),
      { ...env, DEV_ROUTES: 'true' },
      { now },
    );
    expect(response.status).toBe(200);
    expect(await countCalls('seattle-fire')).toBe(3);
  });

  it('rejects writes to the public API', async () => {
    expect((await get('/api/boards', { method: 'POST' })).status).toBe(405);
  });
});

describe('per-client rate limits', () => {
  function limiter(allow: boolean) {
    const keys: string[] = [];
    const binding: RateLimit = {
      async limit({ key }) {
        keys.push(key);
        return { success: allow };
      },
    };
    return { binding, keys };
  }

  function request(path: string, client?: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (client) headers.set('CF-Connecting-IP', client);
    return new Request(`https://fire.hardenwallace.dev${path}`, { ...init, headers });
  }

  it('answers 429 with Retry-After once a client is over the API limit', async () => {
    const api = limiter(false);
    const response = await handleApi(
      request('/api/boards/seattle-fire/calls', '198.51.100.4'),
      { ...env, API_LIMITER: api.binding },
      { now },
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(api.keys).toEqual(['198.51.100.4']);
  });

  it('serves clients under the limit', async () => {
    const api = limiter(true);
    const response = await handleApi(
      request('/api/boards', '198.51.100.4'),
      { ...env, API_LIMITER: api.binding },
      { now },
    );
    expect(response.status).toBe(200);
  });

  it('limits live connections with their own, stricter limiter', async () => {
    const api = limiter(true);
    const live = limiter(false);
    const response = await handleApi(
      request('/api/boards/seattle-fire/live', '198.51.100.4', {
        headers: { Upgrade: 'websocket' },
      }),
      { ...env, API_LIMITER: api.binding, LIVE_LIMITER: live.binding },
      { now },
    );
    expect(response.status).toBe(429);
    expect(live.keys).toEqual(['198.51.100.4']);
    expect(api.keys).toEqual([]);
  });

  it('does not limit requests without a client address (local development)', async () => {
    const api = limiter(false);
    const response = await handleApi(
      request('/api/boards'),
      { ...env, API_LIMITER: api.binding },
      { now },
    );
    expect(response.status).toBe(200);
    expect(api.keys).toEqual([]);
  });
});

describe('response headers', () => {
  it.each([
    '/api/boards',
    '/api/boards/seattle-fire/calls',
    '/api/boards/seattle-fire/summary',
    '/api/boards/gotham-fire',
    '/api/nope',
  ])('%s carries the security headers and no CORS grant', async (path) => {
    const response = await get(path);
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
      expect(response.headers.get(name)).toBe(value);
    }
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('lets browsers reuse read responses briefly and never caches errors', async () => {
    expect((await get('/api/boards/seattle-fire/calls')).headers.get('Cache-Control')).toBe(
      'public, max-age=15',
    );
    expect((await get('/api/boards/seattle-fire/summary')).headers.get('Cache-Control')).toBe(
      'public, max-age=300',
    );
    expect((await get('/api/boards/gotham-fire')).headers.get('Cache-Control')).toBe('no-store');
  });
});
