import { z } from 'zod';
import { requireBoard } from '../../shared/boards';
import { isLocalTimestamp, utcToLocal } from '../time';
import { parseRows } from './contract';
import { fetchSocrata, toCoordinate } from './socrata';
import type { SourceAdapter, SourceRecord } from './types';

const board = requireBoard('san-francisco-fire');

const OVERLAP_MS = 6 * 60 * 60 * 1000;
const FIRST_RUN_MS = 72 * 60 * 60 * 1000;

const localTimestamp = z.string().refine(isLocalTimestamp, 'expected a floating timestamp');

export const SanFranciscoRow = z.object({
  call_number: z.string().trim().min(1),
  unit_id: z.string().trim().optional(),
  call_type: z.string().trim().min(1),
  received_dttm: localTimestamp,
  address: z.string().optional(),
  case_location: z
    .object({
      type: z.literal('Point'),
      coordinates: z.tuple([z.number(), z.number()]),
    })
    .optional(),
  unit_sequence_in_call_dispatch: z.union([z.string(), z.number()]).optional(),
});
export type SanFranciscoRow = z.infer<typeof SanFranciscoRow>;

function sequence(row: SanFranciscoRow): number {
  const n = Number(row.unit_sequence_in_call_dispatch);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

export const sanFranciscoAdapter: SourceAdapter<SanFranciscoRow> = {
  board,

  fetchRows({ fetch, now, newestStoredAt, appToken }) {
    const since = newestStoredAt
      ? new Date(Date.parse(newestStoredAt) - OVERLAP_MS)
      : new Date(now.getTime() - FIRST_RUN_MS);
    return fetchSocrata(
      fetch,
      {
        domain: 'data.sfgov.org',
        dataset: 'nuek-vuh3',
        select: [
          'call_number',
          'unit_id',
          'call_type',
          'received_dttm',
          'address',
          'case_location',
          'unit_sequence_in_call_dispatch',
        ],
        timeColumn: 'received_dttm',
        since: utcToLocal(since, board.timeZone),
        order: 'received_dttm ASC, call_number ASC',
        // About a day and a half of unit rows: a whole daily batch plus the overlap fits, and a
        // longer backlog is worked through oldest-first over the next hourly polls, keeping each
        // poll small for the Workers CPU limit.
        limit: 2000,
      },
      appToken,
    );
  },

  parse(payload) {
    return parseRows('SF Fire/EMS Dispatched Calls for Service', SanFranciscoRow, payload);
  },

  normalize(rows) {
    // The dataset has one row per responding unit. Group them back into calls, taking the call's
    // details from the first-dispatched unit's row.
    const byCall = new Map<string, SanFranciscoRow[]>();
    for (const row of rows) {
      const group = byCall.get(row.call_number);
      if (group) group.push(row);
      else byCall.set(row.call_number, [row]);
    }

    const records: SourceRecord[] = [];
    for (const [callNumber, group] of byCall) {
      group.sort((a, b) => sequence(a) - sequence(b));
      const [primary] = group;
      if (!primary) continue;
      const units = [...new Set(group.flatMap((row) => (row.unit_id ? [row.unit_id] : [])))];
      const received = group
        .map((row) => row.received_dttm.slice(0, 19))
        .reduce((earliest, value) => (value < earliest ? value : earliest));
      const [lon, lat] = primary.case_location?.coordinates ?? [undefined, undefined];
      records.push({
        sourceId: callNumber,
        receivedLocal: received,
        rawType: primary.call_type,
        address: primary.address?.trim() ?? '',
        lat: toCoordinate(lat, 90),
        lon: toCoordinate(lon, 180),
        units,
      });
    }
    return records;
  },
};
