import { describe, expect, it } from 'vitest';
import { classifyCallType } from '../../src/shared/call-types';
import { FeedContractError } from '../../src/worker/sources/errors';
import { seattleAdapter } from '../../src/worker/sources/seattle';
import fixture from '../fixtures/seattle-fire.json';
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch';

const rows = fixture as Record<string, unknown>[];

describe('Seattle Real Time Fire 911 Calls contract', () => {
  it('accepts every row of the recorded feed', () => {
    const parsed = seattleAdapter.parse(rows);
    expect(rows.length).toBeGreaterThan(100);
    expect(parsed.rejected).toBe(0);
    expect(parsed.rows).toHaveLength(rows.length);
  });

  it('normalizes one record per incident number', () => {
    const records = seattleAdapter.normalize(seattleAdapter.parse(rows).rows);
    const incidents = new Set(rows.map((row) => row['incident_number']));
    expect(records).toHaveLength(incidents.size);
    for (const record of records) {
      expect(record.sourceId).toMatch(/^F\d+$/);
      expect(record.receivedLocal).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
      expect(record.rawType.length).toBeGreaterThan(0);
      expect(record.units).toEqual([]);
    }
  });

  it('parses coordinates inside the Seattle area', () => {
    const records = seattleAdapter.normalize(seattleAdapter.parse(rows).rows);
    const located = records.filter((r) => r.lat !== null && r.lon !== null);
    expect(located.length).toBeGreaterThan(records.length * 0.9);
    for (const r of located) {
      expect(r.lat).toBeGreaterThan(47.4);
      expect(r.lat).toBeLessThan(47.8);
      expect(r.lon).toBeGreaterThan(-122.5);
      expect(r.lon).toBeLessThan(-122.2);
    }
  });

  it('has explainers for most of the calls it publishes', () => {
    const explained = rows.filter(
      (row) => classifyCallType('seattle-fire', String(row['type'])).typeSlug !== null,
    );
    expect(explained.length / rows.length).toBeGreaterThan(0.75);
  });

  it('fails loudly when a required column is renamed', () => {
    const renamed = rows.map(({ datetime, ...rest }) => ({ ...rest, call_datetime: datetime }));
    expect(() => seattleAdapter.parse(renamed)).toThrow(FeedContractError);
    expect(() => seattleAdapter.parse(renamed)).toThrow(/datetime/);
  });

  it('fails loudly when timestamps change format', () => {
    const zoned = rows.map((row) => ({ ...row, datetime: `${String(row['datetime'])}Z` }));
    expect(() => seattleAdapter.parse(zoned)).toThrow(FeedContractError);
  });

  it('fails loudly on a non-array payload such as a Socrata error body', () => {
    expect(() => seattleAdapter.parse({ error: true, message: 'query timeout' })).toThrow(
      /expected a JSON array/,
    );
  });

  it('skips a few malformed rows without failing the poll', () => {
    const noisy = [...rows.slice(0, 20), { type: 'Aid Response' }, { incident_number: '' }];
    const parsed = seattleAdapter.parse(noisy);
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.rejected).toBe(2);
    expect(parsed.issues[0]).toMatch(/row 20/);
  });

  it('keeps the later row when an incident number repeats', () => {
    const base = { incident_number: 'F1', datetime: '2026-12-14T10:00:00.000', address: '1 A St' };
    const records = seattleAdapter.normalize([
      { ...base, type: 'Aid Response' },
      { ...base, type: 'Medic Response' },
    ]);
    expect(records).toHaveLength(1);
    expect(records[0]!.rawType).toBe('Medic Response');
  });
});

describe('Seattle polling', () => {
  const now = new Date('2026-12-15T02:30:00Z');

  it('asks for the last 24 hours on the first run', async () => {
    const fake = fakeFetch({ 'data.seattle.gov': () => jsonResponse([]) });
    await seattleAdapter.fetchRows({ fetch: fake.fetch, now, newestStoredAt: null });
    const url = fake.requests[0]!.url;
    expect(url.pathname).toBe('/resource/kzjm-xkqj.json');
    expect(url.searchParams.get('$where')).toBe("datetime > '2026-12-13T18:30:00'");
    expect(url.searchParams.get('$order')).toBe('datetime ASC, incident_number ASC');
    expect(url.searchParams.get('$limit')).toBe('1000');
    expect(fake.requests[0]!.headers.get('User-Agent')).toBe('fire-ems-live/0.1');
    expect(fake.requests[0]!.headers.has('X-App-Token')).toBe(false);
  });

  it('re-reads a two-hour overlap behind the newest stored call', async () => {
    const fake = fakeFetch({ 'data.seattle.gov': () => jsonResponse([]) });
    await seattleAdapter.fetchRows({
      fetch: fake.fetch,
      now,
      newestStoredAt: '2026-12-15T02:24:00.000Z',
      appToken: 'test-token',
    });
    expect(fake.requests[0]!.url.searchParams.get('$where')).toBe(
      "datetime > '2026-12-14T16:24:00'",
    );
    expect(fake.requests[0]!.headers.get('X-App-Token')).toBe('test-token');
  });

  it('surfaces HTTP errors', async () => {
    const fake = fakeFetch({ 'data.seattle.gov': () => new Response('busy', { status: 503 }) });
    await expect(
      seattleAdapter.fetchRows({ fetch: fake.fetch, now, newestStoredAt: null }),
    ).rejects.toThrow(/responded 503/);
  });
});
