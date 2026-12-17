import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { listRecentCalls, readFeedStatus } from '../../src/worker/db';
import { ingestBoard, ingestPayload, runScheduledIngest } from '../../src/worker/ingest';
import { sanFranciscoAdapter } from '../../src/worker/sources/san-francisco';
import { seattleAdapter } from '../../src/worker/sources/seattle';
import { utcToLocal } from '../../src/worker/time';
import sfFixture from '../fixtures/san-francisco-fire.json';
import seattleFixture from '../fixtures/seattle-fire.json';
import { clearDatabase, countCalls } from '../helpers/db';
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch';

const seattleRows = seattleFixture as Record<string, string>[];
const newestSeattleLocal = seattleRows
  .map((row) => row['datetime']!)
  .sort()
  .at(-1)!;
// Ten minutes after the newest call in the recording; the board should look healthy.
const now = new Date(Date.parse(`${newestSeattleLocal.slice(0, 19)}-08:00`) + 10 * 60_000);

beforeEach(clearDatabase);

describe('ingestPayload', () => {
  it('stores each Seattle incident once', async () => {
    const report = await ingestPayload(env, seattleAdapter, seattleRows, now);
    const incidents = new Set(seattleRows.map((row) => row['incident_number'])).size;
    expect(report).toMatchObject({ ok: true, inserted: incidents, updated: 0, rejected: 0 });
    expect(await countCalls('seattle-fire')).toBe(incidents);
  });

  it('is idempotent when the same rows arrive again', async () => {
    await ingestPayload(env, seattleAdapter, seattleRows, now);
    const again = await ingestPayload(
      env,
      seattleAdapter,
      seattleRows,
      new Date(now.getTime() + 300_000),
    );
    expect(again).toMatchObject({ ok: true, inserted: 0, updated: 0, unchanged: again.fetched });
  });

  it('updates a call the agency corrected and keeps when it was first seen', async () => {
    await ingestPayload(env, seattleAdapter, seattleRows, now);
    const target = seattleRows.at(-1)!;
    const corrected = seattleRows.map((row) =>
      row === target ? { ...row, type: 'Fire in Building' } : row,
    );
    const later = new Date(now.getTime() + 300_000);
    const report = await ingestPayload(env, seattleAdapter, corrected, later);
    expect(report).toMatchObject({ inserted: 0, updated: 1 });

    const [newest] = await listRecentCalls(env.DB, 'seattle-fire', 1);
    expect(newest).toMatchObject({
      sourceId: target['incident_number'],
      rawType: 'Fire in Building',
      category: 'fire',
      typeSlug: 'structure-fire',
      firstSeenAt: now.toISOString(),
      updatedAt: later.toISOString(),
    });
  });

  it('stores medical and unclassified calls at block level only', async () => {
    await ingestPayload(env, seattleAdapter, seattleRows, now);
    const calls = await listRecentCalls(env.DB, 'seattle-fire', 250);
    const sensitive = calls.filter((c) => c.category === 'medical' || c.category === 'other');
    expect(sensitive.length).toBeGreaterThan(0);
    for (const call of sensitive) {
      expect(call.address).not.toMatch(/^\d+[A-Za-z]?\s(?!block of)/);
      for (const coordinate of [call.lat, call.lon]) {
        if (coordinate !== null) expect(Math.round(coordinate * 1000) / 1000).toBe(coordinate);
      }
    }
  });

  it('converts local feed times to UTC using the board time zone', async () => {
    await ingestPayload(env, seattleAdapter, seattleRows, now);
    for (const call of await listRecentCalls(env.DB, 'seattle-fire', 50)) {
      expect(utcToLocal(new Date(call.receivedAt), 'America/Los_Angeles')).toBe(call.receivedLocal);
    }
  });

  it('groups San Francisco unit rows into calls', async () => {
    const report = await ingestPayload(env, sanFranciscoAdapter, sfFixture, now);
    const calls = new Set((sfFixture as { call_number: string }[]).map((r) => r.call_number));
    expect(report.inserted).toBe(calls.size);
    const stored = await listRecentCalls(env.DB, 'san-francisco-fire', 250);
    expect(stored.some((c) => c.units.length > 1)).toBe(true);
  });

  it('records a contract failure without touching stored calls', async () => {
    await ingestPayload(env, seattleAdapter, seattleRows, now);
    const before = await countCalls('seattle-fire');
    const report = await ingestPayload(env, seattleAdapter, [{ unexpected: 'shape' }], now);

    expect(report.ok).toBe(false);
    expect(report.error).toMatch(/^FeedContractError/);
    expect(await countCalls('seattle-fire')).toBe(before);
    const status = await readFeedStatus(env.DB, 'seattle-fire');
    expect(status.consecutiveFailures).toBe(1);
    expect(status.lastError).toMatch(/format may have changed/);
  });
});

describe('ingestBoard', () => {
  it('fetches, stores and records success', async () => {
    const fake = fakeFetch({ 'data.seattle.gov': () => jsonResponse(seattleRows) });
    const report = await ingestBoard(env, seattleAdapter, { fetch: fake.fetch, now: () => now });
    expect(report.ok).toBe(true);
    const status = await readFeedStatus(env.DB, 'seattle-fire');
    expect(status).toMatchObject({ lastSuccessAt: now.toISOString(), consecutiveFailures: 0 });
  });

  it('uses the newest stored call as the next watermark', async () => {
    const fake = fakeFetch({ 'data.seattle.gov': () => jsonResponse(seattleRows) });
    const deps = { fetch: fake.fetch, now: () => now };
    await ingestBoard(env, seattleAdapter, deps);
    await ingestBoard(env, seattleAdapter, deps);
    const twoHoursBefore = new Date(
      Date.parse(`${newestSeattleLocal.slice(0, 19)}-08:00`) - 2 * 3_600_000,
    );
    expect(fake.requests[1]!.url.searchParams.get('$where')).toBe(
      `datetime > '${utcToLocal(twoHoursBefore, 'America/Los_Angeles')}'`,
    );
  });

  it('counts consecutive HTTP failures and resets on success', async () => {
    let healthy = false;
    const fake = fakeFetch({
      'data.seattle.gov': () =>
        healthy ? jsonResponse(seattleRows) : new Response('down', { status: 500 }),
    });
    const deps = { fetch: fake.fetch, now: () => now };
    for (let i = 0; i < 3; i++) {
      expect((await ingestBoard(env, seattleAdapter, deps)).ok).toBe(false);
    }
    expect((await readFeedStatus(env.DB, 'seattle-fire')).consecutiveFailures).toBe(3);

    healthy = true;
    expect((await ingestBoard(env, seattleAdapter, deps)).ok).toBe(true);
    expect((await readFeedStatus(env.DB, 'seattle-fire')).consecutiveFailures).toBe(0);
  });
});

describe('runScheduledIngest', () => {
  const routes = {
    'data.seattle.gov': () => jsonResponse(seattleRows),
    'data.sfgov.org': () => jsonResponse(sfFixture),
  };

  it('polls every board on the first run and only due boards afterwards', async () => {
    const fake = fakeFetch(routes);
    const first = await runScheduledIngest(env, { fetch: fake.fetch, now: () => now });
    expect(first.map((r) => r.board).sort()).toEqual(['san-francisco-fire', 'seattle-fire']);

    // Five minutes later Seattle is due again but San Francisco (hourly) is not.
    const later = new Date(now.getTime() + 5 * 60_000);
    const second = await runScheduledIngest(env, { fetch: fake.fetch, now: () => later });
    expect(second.map((r) => r.board)).toEqual(['seattle-fire']);
  });

  it('keeps polling the other boards when one feed fails', async () => {
    const fake = fakeFetch({ ...routes, 'data.sfgov.org': () => jsonResponse({ error: true }) });
    const reports = await runScheduledIngest(env, { fetch: fake.fetch, now: () => now });
    expect(reports.find((r) => r.board === 'seattle-fire')?.ok).toBe(true);
    expect(reports.find((r) => r.board === 'san-francisco-fire')?.ok).toBe(false);
  });

  it('waits longer before retrying a feed that keeps failing', async () => {
    const down = fakeFetch({
      'data.seattle.gov': () => new Response('Service Unavailable', { status: 503 }),
      'data.sfgov.org': () => jsonResponse(sfFixture),
    });
    const at = (minutes: number) => () => new Date(now.getTime() + minutes * 60_000);
    const seattleAttempts = () =>
      down.requests.filter((r) => r.url.hostname === 'data.seattle.gov').length;

    // Failures at 0, 10 and 30 minutes; the runs in between leave the feed alone.
    for (const minutes of [0, 5, 10, 15, 20, 25, 30, 35]) {
      await runScheduledIngest(env, { fetch: down.fetch, now: at(minutes) });
    }
    expect(seattleAttempts()).toBe(3);

    // Back to normal after one successful poll.
    const up = fakeFetch(routes);
    await runScheduledIngest(env, { fetch: up.fetch, now: at(70) });
    await runScheduledIngest(env, { fetch: up.fetch, now: at(75) });
    expect(up.requests.filter((r) => r.url.hostname === 'data.seattle.gov')).toHaveLength(2);
  });

  it('prunes calls past the retention window', async () => {
    await ingestPayload(env, seattleAdapter, seattleRows, now);
    const muchLater = new Date(now.getTime() + 31 * 24 * 3_600_000);
    const fake = fakeFetch({
      'data.seattle.gov': () => jsonResponse([]),
      'data.sfgov.org': () => jsonResponse([]),
    });
    await runScheduledIngest(env, { fetch: fake.fetch, now: () => muchLater });
    expect(await countCalls('seattle-fire')).toBe(0);
  });
});

describe('test isolation', () => {
  it('cannot reach the real network', async () => {
    const response = await fetch('https://data.seattle.gov/resource/kzjm-xkqj.json');
    expect(response.status).toBe(599);
  });
});
