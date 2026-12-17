import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Call, WeeklySummary } from '../../src/shared/types';
import { handleApi } from '../../src/worker/api';
import { readStoredSummary } from '../../src/worker/db';
import { ingestPayload, SUMMARY_REFRESH_MINUTES } from '../../src/worker/ingest';
import { seattleAdapter } from '../../src/worker/sources/seattle';
import { utcToLocal } from '../../src/worker/time';
import seattleFixture from '../fixtures/seattle-fire.json';
import { clearDatabase } from '../helpers/db';
import { memoryCache } from '../helpers/memory-cache';

const rows = seattleFixture as Record<string, string>[];
const newestLocal = rows
  .map((r) => r['datetime']!)
  .sort()
  .at(-1)!;
const now = new Date(Date.parse(`${newestLocal.slice(0, 19)}-08:00`) + 10 * 60_000);

function newCall(id: string, at: Date) {
  return {
    incident_number: id,
    type: 'Fire in Building',
    datetime: `${utcToLocal(at, 'America/Los_Angeles')}.000`,
    address: '600 4th Ave',
    latitude: '47.6036',
    longitude: '-122.3297',
  };
}

async function calls(cache: ReturnType<typeof memoryCache>['cache'], query = '', at = now) {
  const response = await handleApi(
    new Request(`https://fire.hardenwallace.dev/api/boards/seattle-fire/calls${query}`),
    env,
    { now: at, cache },
  );
  return (await response.json<{ calls: Call[] }>()).calls;
}

beforeEach(async () => {
  await clearDatabase();
  await ingestPayload(env, seattleAdapter, rows, now);
});

describe('edge-cached call lists', () => {
  it('serves a repeat request from the cache', async () => {
    const { cache, entries, hits } = memoryCache();
    const first = await calls(cache);
    const second = await calls(cache);
    expect(second).toEqual(first);
    expect(entries.size).toBe(1);
    expect(hits).toHaveLength(1);
  });

  it('shares one entry across page sizes and query strings', async () => {
    const { cache, entries } = memoryCache();
    expect(await calls(cache, '?limit=5')).toHaveLength(5);
    expect(await calls(cache, '?limit=250')).toHaveLength(250);
    expect(await calls(cache, '?limit=100&nocache=123')).toHaveLength(100);
    expect(entries.size).toBe(1);
  });

  it('shows a newly stored call at once', async () => {
    const { cache, entries } = memoryCache();
    await calls(cache);
    const later = new Date(now.getTime() + 5 * 60_000);
    await ingestPayload(env, seattleAdapter, [newCall('FCACHE1', later)], later);
    const fresh = await calls(cache, '', later);
    expect(fresh[0]?.sourceId).toBe('FCACHE1');
    expect(entries.size).toBe(2);
  });

  it('keeps using the cached entry when a poll changes nothing', async () => {
    const { cache, hits } = memoryCache();
    await calls(cache);
    const later = new Date(now.getTime() + 5 * 60_000);
    await ingestPayload(env, seattleAdapter, rows, later);
    await calls(cache, '', later);
    expect(hits).toHaveLength(1);
  });
});

describe('stored weekly summary', () => {
  async function summary(): Promise<WeeklySummary> {
    const response = await handleApi(
      new Request('https://fire.hardenwallace.dev/api/boards/seattle-fire/summary'),
      env,
      { now },
    );
    return response.json<WeeklySummary>();
  }

  it('is stored by ingest and matches a fresh computation', async () => {
    const stored = await readStoredSummary(env.DB, 'seattle-fire');
    expect(stored?.summary.totalCalls).toBe(rows.length);
    expect(await summary()).toEqual(stored?.summary);
  });

  it(`is recomputed at most every ${SUMMARY_REFRESH_MINUTES} minutes, and only after a change`, async () => {
    const before = (await summary()).totalCalls;

    const soon = new Date(now.getTime() + 5 * 60_000);
    await ingestPayload(env, seattleAdapter, [newCall('FSUM1', soon)], soon);
    expect((await summary()).totalCalls).toBe(before);

    const hourLater = new Date(now.getTime() + (SUMMARY_REFRESH_MINUTES + 1) * 60_000);
    await ingestPayload(env, seattleAdapter, rows, hourLater);
    // Nothing changed in this poll, but the earlier change is still pending.
    expect((await summary()).totalCalls).toBe(before + 1);
    const computedAt = (await readStoredSummary(env.DB, 'seattle-fire'))?.computedAt;

    const twoHoursLater = new Date(now.getTime() + 2 * (SUMMARY_REFRESH_MINUTES + 1) * 60_000);
    await ingestPayload(env, seattleAdapter, rows, twoHoursLater);
    expect((await readStoredSummary(env.DB, 'seattle-fire'))?.computedAt).toBe(computedAt);
  });

  it('does not fail the poll when the summary cannot be refreshed', async () => {
    const broken = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (query: string) => {
            if (query.includes('summaries')) throw new Error('summaries unavailable');
            return target.prepare(query);
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const later = new Date(now.getTime() + 5 * 60_000);
    const report = await ingestPayload(
      { ...env, DB: broken },
      seattleAdapter,
      [newCall('FSUM2', later)],
      later,
    );
    expect(report.ok).toBe(true);
    expect(report.inserted).toBe(1);
  });
});
