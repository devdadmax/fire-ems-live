import { describe, expect, it } from 'vitest';
import {
  describeStatus,
  formatAge,
  formatCallTime,
  formatHourRange,
} from '../../site/src/lib/format';
import { getBoard } from '../../src/shared/boards';
import type { FeedStatus } from '../../src/shared/types';

const seattle = getBoard('seattle-fire')!;
const now = new Date('2026-12-15T02:30:00Z');

function status(overrides: Partial<FeedStatus>): FeedStatus {
  return {
    board: 'seattle-fire',
    state: 'ok',
    lastAttemptAt: now.toISOString(),
    lastSuccessAt: now.toISOString(),
    lastError: null,
    consecutiveFailures: 0,
    newestCallAt: '2026-12-15T02:18:00Z',
    lagMinutes: 12,
    checkedAt: now.toISOString(),
    ...overrides,
  };
}

describe('formatAge', () => {
  it.each([
    [0, 'less than a minute'],
    [12, '12 min'],
    [60, '1 hr'],
    [75, '1 hr 15 min'],
    [7 * 60 + 20, '7 hr'],
    [3 * 24 * 60, '3 days'],
  ])('%i minutes reads as %s', (minutes, expected) => {
    expect(formatAge(minutes)).toBe(expected);
  });
});

describe('describeStatus', () => {
  it('reports a healthy feed with the age of the newest call', () => {
    expect(describeStatus(seattle, status({}), now)).toEqual({
      tone: 'ok',
      text: 'Up to date with the feed. Newest call: 12 min ago.',
    });
  });

  it('says plainly when data is late', () => {
    const late = describeStatus(
      seattle,
      status({ state: 'late', newestCallAt: '2026-12-15T00:30:00Z' }),
      now,
    );
    expect(late.tone).toBe('warn');
    expect(late.text).toBe(
      "Seattle data is running late: the newest call is 2 hr old. The agency's feed may be delayed.",
    );
  });

  it('says when the feed is not responding', () => {
    const failing = describeStatus(
      seattle,
      status({ state: 'failing', lastSuccessAt: '2026-12-15T02:00:00Z' }),
      now,
    );
    expect(failing.tone).toBe('error');
    expect(failing.text).toContain('not responding');
    expect(failing.text).toContain('30 min ago');
  });

  it('waits politely before the first poll', () => {
    expect(
      describeStatus(seattle, status({ state: 'pending', newestCallAt: null }), now).text,
    ).toBe('Waiting for the first update from the Seattle feed.');
  });
});

describe('formatCallTime', () => {
  it('shows only the time for calls from the same local day', () => {
    expect(formatCallTime('2026-12-15T02:18:00Z', 'America/Los_Angeles', now)).toBe('6:18 PM');
  });

  it('adds the date for older calls', () => {
    expect(formatCallTime('2026-12-13T11:06:58Z', 'America/Los_Angeles', now)).toBe(
      'Dec 13, 3:06 AM',
    );
  });
});

describe('formatHourRange', () => {
  it('labels hours on a 12-hour clock', () => {
    expect(formatHourRange(0)).toBe('12 AM–1 AM');
    expect(formatHourRange(11)).toBe('11 AM–12 PM');
    expect(formatHourRange(23)).toBe('11 PM–12 AM');
  });
});
