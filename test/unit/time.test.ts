import { describe, expect, it } from 'vitest';
import { isLocalTimestamp, localToUtc, utcToLocal } from '../../src/worker/time';

const LA = 'America/Los_Angeles';

describe('localToUtc', () => {
  it('converts Pacific standard time', () => {
    expect(localToUtc('2026-12-14T18:24:00.000', LA).toISOString()).toBe(
      '2026-12-15T02:24:00.000Z',
    );
  });

  it('converts Pacific daylight time', () => {
    expect(localToUtc('2026-07-04T21:30:00', LA).toISOString()).toBe('2026-07-05T04:30:00.000Z');
  });

  it('resolves the repeated hour at the end of DST to the earlier instant', () => {
    // 2026-11-01 01:30 happens twice in Los Angeles: 08:30Z (PDT) and 09:30Z (PST).
    expect(localToUtc('2026-11-01T01:30:00', LA).toISOString()).toBe('2026-11-01T08:30:00.000Z');
  });

  it('maps a time inside the spring-forward gap to a real instant', () => {
    // 2026-03-08 02:30 does not exist in Los Angeles.
    const result = localToUtc('2026-03-08T02:30:00', LA);
    expect(utcToLocal(result, LA)).toBe('2026-03-08T01:30:00');
  });

  it('rejects strings that are not floating timestamps', () => {
    expect(() => localToUtc('2026-12-14T18:24:00Z', LA)).toThrow(RangeError);
    expect(() => localToUtc('yesterday', LA)).toThrow(RangeError);
  });
});

describe('utcToLocal', () => {
  it('round-trips with localToUtc', () => {
    for (const local of ['2026-01-01T00:00:00', '2026-06-30T23:59:59', '2026-12-14T18:24:00']) {
      expect(utcToLocal(localToUtc(local, LA), LA)).toBe(local);
    }
  });

  it('round-trips every few minutes across both DST changes and in other zones', () => {
    const zones = [LA, 'America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe', 'Europe/London'];
    const starts = ['2026-03-07T00:00:00Z', '2026-10-03T00:00:00Z', '2026-10-31T00:00:00Z'];
    for (const zone of zones) {
      for (const start of starts) {
        // Three days, every 7 minutes, so both quarter-hour boundaries and odd minutes are hit.
        for (let t = Date.parse(start); t < Date.parse(start) + 3 * 86_400_000; t += 7 * 60_000) {
          const instant = new Date(t);
          const local = utcToLocal(instant, zone);
          const back = localToUtc(local, zone);
          // Ambiguous fall-back wall times resolve to the earlier instant, so only check that
          // the wall clock agrees there.
          expect(utcToLocal(back, zone)).toBe(local);
          if (back.getTime() !== t) expect(back.getTime()).toBeLessThan(t);
        }
      }
    }
  });

  it('formats midnight as hour 00', () => {
    expect(utcToLocal(new Date('2026-12-15T08:00:00Z'), LA)).toBe('2026-12-15T00:00:00');
  });
});

describe('isLocalTimestamp', () => {
  it('accepts Socrata floating timestamps with and without milliseconds', () => {
    expect(isLocalTimestamp('2026-12-14T18:24:00.000')).toBe(true);
    expect(isLocalTimestamp('2026-12-14T18:24:00')).toBe(true);
    expect(isLocalTimestamp("2026-12-14T18:24:00' OR 1=1")).toBe(false);
  });
});
