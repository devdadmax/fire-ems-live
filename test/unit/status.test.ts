import { describe, expect, it } from 'vitest';
import { getBoard } from '../../src/shared/boards';
import {
  feedState,
  isDue,
  pollDelayMinutes,
  toFeedStatus,
  type FeedStatusRow,
} from '../../src/worker/status';

const seattle = getBoard('seattle-fire')!;
const sf = getBoard('san-francisco-fire')!;
const now = new Date('2026-12-14T20:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();

const healthy: FeedStatusRow = {
  lastAttemptAt: minutesAgo(2),
  lastSuccessAt: minutesAgo(2),
  lastError: null,
  consecutiveFailures: 0,
  newestCallAt: minutesAgo(12),
};

describe('feedState', () => {
  it('is pending before the first poll', () => {
    expect(
      feedState(
        seattle,
        { ...healthy, lastAttemptAt: null, lastSuccessAt: null, newestCallAt: null },
        now,
      ),
    ).toBe('pending');
  });

  it('is ok when recent calls are flowing', () => {
    expect(feedState(seattle, healthy, now)).toBe('ok');
  });

  it('is late when the newest call is older than the board allows', () => {
    expect(feedState(seattle, { ...healthy, newestCallAt: minutesAgo(61) }, now)).toBe('late');
  });

  it('uses each board’s own threshold', () => {
    // A day-old call is normal for San Francisco's daily dataset.
    const dayOld = { ...healthy, newestCallAt: minutesAgo(24 * 60) };
    expect(feedState(sf, dayOld, now)).toBe('ok');
    expect(feedState(seattle, dayOld, now)).toBe('late');
  });

  it('is late when polling itself has stopped', () => {
    expect(feedState(seattle, { ...healthy, lastSuccessAt: minutesAgo(30) }, now)).toBe('late');
  });

  it('tolerates a couple of failed polls, then reports failing', () => {
    expect(feedState(seattle, { ...healthy, consecutiveFailures: 2 }, now)).toBe('ok');
    expect(feedState(seattle, { ...healthy, consecutiveFailures: 3 }, now)).toBe('failing');
  });

  it('is failing when no poll has ever succeeded', () => {
    expect(
      feedState(seattle, { ...healthy, lastSuccessAt: null, consecutiveFailures: 1 }, now),
    ).toBe('failing');
  });
});

describe('toFeedStatus', () => {
  it('reports lag in whole minutes', () => {
    expect(toFeedStatus(seattle, healthy, now).lagMinutes).toBe(12);
    expect(toFeedStatus(seattle, { ...healthy, newestCallAt: null }, now).lagMinutes).toBeNull();
  });
});

describe('isDue', () => {
  it('polls a board that has never been polled', () => {
    expect(isDue(sf, null, now)).toBe(true);
  });

  it('respects the poll interval with a minute of slack', () => {
    expect(isDue(seattle, minutesAgo(4), now)).toBe(true);
    expect(isDue(seattle, minutesAgo(3), now)).toBe(false);
    expect(isDue(sf, minutesAgo(30), now)).toBe(false);
    expect(isDue(sf, minutesAgo(59), now)).toBe(true);
  });

  it('backs off while a feed keeps failing, up to eight intervals', () => {
    expect([0, 1, 2, 3, 4, 10].map((n) => pollDelayMinutes(seattle, n))).toEqual([
      5, 10, 20, 40, 40, 40,
    ]);
    expect(pollDelayMinutes(sf, 5)).toBe(480);
    expect(isDue(seattle, minutesAgo(5), now, 1)).toBe(false);
    expect(isDue(seattle, minutesAgo(9), now, 1)).toBe(true);
    expect(isDue(seattle, minutesAgo(30), now, 3)).toBe(false);
    expect(isDue(seattle, minutesAgo(39), now, 3)).toBe(true);
  });
});
