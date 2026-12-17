import { describe, expect, it } from 'vitest';
import { FeedContractError } from '../../src/worker/sources/errors';
import { sanFranciscoAdapter, type SanFranciscoRow } from '../../src/worker/sources/san-francisco';
import fixture from '../fixtures/san-francisco-fire.json';
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch';

const rows = fixture as Record<string, unknown>[];

describe('SF Fire/EMS Dispatched Calls for Service contract', () => {
  it('accepts every row of the recorded feed', () => {
    const parsed = sanFranciscoAdapter.parse(rows);
    expect(rows.length).toBeGreaterThan(100);
    expect(parsed.rejected).toBe(0);
  });

  it('groups per-unit rows into one record per call', () => {
    const records = sanFranciscoAdapter.normalize(sanFranciscoAdapter.parse(rows).rows);
    const callNumbers = new Set(rows.map((row) => row['call_number']));
    expect(records).toHaveLength(callNumbers.size);
    // The dataset is per unit, so there must be fewer calls than rows.
    expect(records.length).toBeLessThan(rows.length);

    const unitRows = rows.filter((row) => row['unit_id']).length;
    const unitsKept = records.reduce((sum, record) => sum + record.units.length, 0);
    expect(unitsKept).toBeLessThanOrEqual(unitRows);
    expect(records.some((record) => record.units.length > 1)).toBe(true);
  });

  it('reads coordinates from the GeoJSON point in longitude, latitude order', () => {
    const records = sanFranciscoAdapter.normalize(sanFranciscoAdapter.parse(rows).rows);
    for (const r of records.filter((record) => record.lat !== null)) {
      expect(r.lat).toBeGreaterThan(37.6);
      expect(r.lat).toBeLessThan(37.9);
      expect(r.lon).toBeLessThan(-122.3);
    }
  });

  it('fails loudly when the location column changes shape', () => {
    const flattened = rows.map((row) => ({ ...row, case_location: 'POINT (-122.4 37.7)' }));
    expect(() => sanFranciscoAdapter.parse(flattened)).toThrow(FeedContractError);
  });

  it('fails loudly when the call number disappears', () => {
    const missing = rows.map(({ call_number: _ignored, ...rest }) => rest);
    expect(() => sanFranciscoAdapter.parse(missing)).toThrow(/call_number/);
  });

  it('takes call details from the first-dispatched unit and lists units in dispatch order', () => {
    const base: SanFranciscoRow = {
      call_number: '1',
      call_type: 'Alarms',
      received_dttm: '2026-12-14T03:00:00.000',
      address: 'MASON ST/POST ST',
    };
    const [record] = sanFranciscoAdapter.normalize([
      { ...base, unit_id: 'T03', unit_sequence_in_call_dispatch: '2', call_type: 'Other' },
      {
        ...base,
        unit_id: 'E03',
        unit_sequence_in_call_dispatch: '1',
        case_location: { type: 'Point', coordinates: [-122.41, 37.78] },
      },
      { ...base, unit_id: 'E03', unit_sequence_in_call_dispatch: '1' },
    ]);
    expect(record).toEqual({
      sourceId: '1',
      receivedLocal: '2026-12-14T03:00:00',
      rawType: 'Alarms',
      address: 'MASON ST/POST ST',
      lat: 37.78,
      lon: -122.41,
      units: ['E03', 'T03'],
    });
  });
});

describe('San Francisco polling', () => {
  it('asks for three days on the first run because the dataset lags by a day', async () => {
    const fake = fakeFetch({ 'data.sfgov.org': () => jsonResponse([]) });
    await sanFranciscoAdapter.fetchRows({
      fetch: fake.fetch,
      now: new Date('2026-12-15T02:30:00Z'),
      newestStoredAt: null,
    });
    const url = fake.requests[0]!.url;
    expect(url.pathname).toBe('/resource/nuek-vuh3.json');
    expect(url.searchParams.get('$where')).toBe("received_dttm > '2026-12-11T18:30:00'");
    expect(url.searchParams.get('$select')).toContain('unit_sequence_in_call_dispatch');
    // Oldest first in bounded pages, so a backlog is worked through over several polls.
    expect(url.searchParams.get('$order')).toBe('received_dttm ASC, call_number ASC');
    expect(url.searchParams.get('$limit')).toBe('2000');
  });
});
