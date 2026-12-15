import { z } from 'zod';
import { requireBoard } from '../../shared/boards';
import { isLocalTimestamp, utcToLocal } from '../time';
import { parseRows } from './contract';
import { fetchSocrata, toCoordinate } from './socrata';
import type { SourceAdapter, SourceRecord } from './types';

const board = requireBoard('seattle-fire');

/** Re-read this much history on every poll so late corrections to recent calls are picked up. */
const OVERLAP_MS = 2 * 60 * 60 * 1000;
const FIRST_RUN_MS = 24 * 60 * 60 * 1000;

const localTimestamp = z.string().refine(isLocalTimestamp, 'expected a floating timestamp');
const numeric = z.union([z.string(), z.number()]);

export const SeattleRow = z.object({
  incident_number: z.string().trim().min(1),
  type: z.string().trim().min(1),
  datetime: localTimestamp,
  address: z.string().optional(),
  latitude: numeric.optional(),
  longitude: numeric.optional(),
});
export type SeattleRow = z.infer<typeof SeattleRow>;

export const seattleAdapter: SourceAdapter<SeattleRow> = {
  board,

  fetchRows({ fetch, now, newestStoredAt, appToken }) {
    const since = newestStoredAt
      ? new Date(Date.parse(newestStoredAt) - OVERLAP_MS)
      : new Date(now.getTime() - FIRST_RUN_MS);
    return fetchSocrata(
      fetch,
      {
        domain: 'data.seattle.gov',
        dataset: 'kzjm-xkqj',
        select: ['incident_number', 'type', 'datetime', 'address', 'latitude', 'longitude'],
        timeColumn: 'datetime',
        since: utcToLocal(since, board.timeZone),
        order: 'datetime ASC, incident_number ASC',
        limit: 1000,
      },
      appToken,
    );
  },

  parse(payload) {
    return parseRows('Seattle Real Time Fire 911 Calls', SeattleRow, payload);
  },

  normalize(rows) {
    // The feed is one row per incident; if an incident number repeats, the later row wins.
    const byIncident = new Map<string, SourceRecord>();
    for (const row of rows) {
      byIncident.set(row.incident_number, {
        sourceId: row.incident_number,
        receivedLocal: row.datetime.slice(0, 19),
        rawType: row.type,
        address: row.address?.trim() ?? '',
        lat: toCoordinate(row.latitude, 90),
        lon: toCoordinate(row.longitude, 180),
        units: [],
      });
    }
    return [...byIncident.values()];
  },
};
