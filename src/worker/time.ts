const LOCAL_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

function wallClockParts(utcMs: number, timeZone: string) {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** Every zone's offset changes only on a quarter-hour UTC boundary. */
const OFFSET_BUCKET_MS = 15 * 60 * 1000;
const MAX_CACHED_OFFSETS = 10_000;
const offsets = new Map<string, number>();

/**
 * The zone's UTC offset at an instant. Formatting a date in a zone is the slowest step of
 * ingest, so offsets are remembered per quarter hour: a poll's calls share a few dozen of them.
 */
function offsetMs(utcMs: number, timeZone: string): number {
  const bucket = Math.floor(utcMs / OFFSET_BUCKET_MS);
  const key = `${timeZone}|${bucket}`;
  const known = offsets.get(key);
  if (known !== undefined) return known;
  const start = bucket * OFFSET_BUCKET_MS;
  const p = wallClockParts(start, timeZone);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - start;
  if (offsets.size >= MAX_CACHED_OFFSETS) offsets.clear();
  offsets.set(key, offset);
  return offset;
}

export function isLocalTimestamp(value: string): boolean {
  return LOCAL_TIMESTAMP.test(value);
}

/**
 * Converts a zone-less wall-clock timestamp (Socrata "floating" timestamps) to a UTC instant.
 * Ambiguous fall-back times resolve to the earlier instant; nonexistent spring-forward times
 * resolve to the hour before the gap.
 */
export function localToUtc(local: string, timeZone: string): Date {
  const match = LOCAL_TIMESTAMP.exec(local);
  if (!match) throw new RangeError(`Not a local timestamp: ${local}`);
  const [, y, mo, d, h, mi, s] = match;
  const wall = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s ?? 0),
  );
  // The second pass corrects a first guess that landed on the other side of a DST change.
  const firstGuess = wall - offsetMs(wall, timeZone);
  return new Date(wall - offsetMs(firstGuess, timeZone));
}

/** Formats a UTC instant as a zone-less wall-clock timestamp, e.g. 2026-12-14T18:24:00. */
export function utcToLocal(instant: Date, timeZone: string): string {
  const p = wallClockParts(instant.getTime(), timeZone);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}
