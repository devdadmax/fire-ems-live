import type { APIRequestContext } from '@playwright/test';
import { expect } from '@playwright/test';
import sanFrancisco from '../test/fixtures/san-francisco-fire.json' with { type: 'json' };
import seattle from '../test/fixtures/seattle-fire.json' with { type: 'json' };

const fixtures = { 'seattle-fire': seattle, 'san-francisco-fire': sanFrancisco } as const;

/** Pushes recorded feed data through the real ingest pipeline via the e2e-only dev route. */
export async function ingest(
  request: APIRequestContext,
  board: keyof typeof fixtures,
  rows: unknown[] = fixtures[board],
): Promise<void> {
  const response = await request.post(`/__dev/boards/${board}/ingest`, { data: rows });
  expect(response.ok(), await response.text()).toBe(true);
}

/** Wall-clock time in Seattle as a Socrata floating timestamp. */
export function seattleNow(offsetMinutes = 0): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(Date.now() + offsetMinutes * 60_000));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}.000`;
}
