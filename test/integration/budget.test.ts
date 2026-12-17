import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { BOARDS } from '../../src/shared/boards';
import { handleApi } from '../../src/worker/api';
import type { Env } from '../../src/worker/env';
import { ingestPayload, runScheduledIngest } from '../../src/worker/ingest';
import { sanFranciscoAdapter } from '../../src/worker/sources/san-francisco';
import { seattleAdapter } from '../../src/worker/sources/seattle';
import sfFixture from '../fixtures/san-francisco-fire.json';
import seattleFixture from '../fixtures/seattle-fire.json';
import { countingDb } from '../helpers/counting-db';
import { clearDatabase } from '../helpers/db';
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch';
import { memoryCache } from '../helpers/memory-cache';

// These bounds guard the free-plan budget in the README: a change that adds a table scan to a hot
// path, or rewrites unchanged calls, fails here.

const newestLocal = (seattleFixture as { datetime: string }[])
  .map((r) => r.datetime)
  .sort()
  .at(-1)!;
const now = new Date(Date.parse(`${newestLocal.slice(0, 19)}-08:00`) + 10 * 60_000);

const counter = countingDb(env.DB);
const countedEnv: Env = { ...env, DB: counter.db };

async function usage(run: () => Promise<unknown>) {
  counter.reset();
  await run();
  return { ...counter.usage };
}

function get(path: string, cache = memoryCache().cache) {
  return handleApi(new Request(`https://fire.hardenwallace.dev${path}`), countedEnv, {
    now,
    cache,
  });
}

beforeEach(async () => {
  await clearDatabase();
  await ingestPayload(env, seattleAdapter, seattleFixture, now);
  await ingestPayload(env, sanFranciscoAdapter, sfFixture, now);
});

describe('D1 rows read per API request', () => {
  it('board list and board status are single-row lookups per board', async () => {
    expect((await usage(() => get('/api/boards'))).rowsRead).toBeLessThanOrEqual(2 * BOARDS.length);
    expect((await usage(() => get('/api/boards/seattle-fire'))).rowsRead).toBeLessThanOrEqual(2);
  });

  it('a cached call list costs two single-row reads', async () => {
    const cache = memoryCache().cache;
    const cold = await usage(() => get('/api/boards/seattle-fire/calls', cache));
    expect(cold.rowsRead).toBeLessThanOrEqual(2 * 250 + 5);
    const warm = await usage(() => get('/api/boards/seattle-fire/calls?limit=7', cache));
    expect(warm.rowsRead).toBeLessThanOrEqual(2);
  });

  it('the weekly summary is one stored row', async () => {
    const summary = await usage(() => get('/api/boards/seattle-fire/summary'));
    expect(summary.rowsRead).toBe(1);
  });
});

describe('D1 usage per poll', () => {
  it('re-ingesting unchanged calls writes only the feed status row', async () => {
    const later = new Date(now.getTime() + 5 * 60_000);
    const repeat = await usage(() =>
      ingestPayload(countedEnv, seattleAdapter, seattleFixture, later),
    );
    expect(repeat.rowsWritten).toBe(1);
    // Looking up the re-read calls by primary key, plus a handful of status reads.
    expect(repeat.rowsRead).toBeLessThanOrEqual(2 * seattleFixture.length + 10);
  });

  it('a cron run with nothing due only reads feed status', async () => {
    const fake = fakeFetch({
      'data.seattle.gov': () => jsonResponse(seattleFixture),
      'data.sfgov.org': () => jsonResponse(sfFixture),
    });
    const soon = new Date(now.getTime() + 60_000);
    const idle = await usage(() =>
      runScheduledIngest(countedEnv, { fetch: fake.fetch, now: () => soon }),
    );
    expect(fake.requests).toHaveLength(0);
    expect(idle.rowsWritten).toBe(0);
    expect(idle.rowsRead).toBeLessThanOrEqual(2 * BOARDS.length + 2);
  });
});
