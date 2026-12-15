import type { Board } from '../../../src/shared/boards';
import type { CallCategory, FeedStatus } from '../../../src/shared/types';

export const CATEGORY_LABELS: Record<CallCategory, string> = {
  medical: 'Medical',
  fire: 'Fire',
  alarm: 'Alarm',
  vehicle: 'Vehicle',
  rescue: 'Rescue',
  hazard: 'Hazard',
  service: 'Service',
  other: 'Other',
};

export function formatAge(minutes: number): string {
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    const rest = minutes % 60;
    return rest === 0 || hours >= 6 ? `${hours} hr` : `${hours} hr ${rest} min`;
  }
  return `${Math.floor(hours / 24)} days`;
}

function minutesSince(iso: string, now: Date): number {
  return Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
}

export interface StatusMessage {
  tone: 'ok' | 'warn' | 'error';
  text: string;
}

/** The sentence shown above a board describing how current its data is. */
export function describeStatus(board: Board, status: FeedStatus, now: Date): StatusMessage {
  const newest = status.newestCallAt ? formatAge(minutesSince(status.newestCallAt, now)) : null;
  switch (status.state) {
    case 'pending':
      return { tone: 'warn', text: `Waiting for the first update from the ${board.city} feed.` };
    case 'failing': {
      const lastGood = status.lastSuccessAt
        ? ` The last successful check was ${formatAge(minutesSince(status.lastSuccessAt, now))} ago.`
        : '';
      return {
        tone: 'error',
        text: `The ${board.city} feed is not responding right now, so this board may be missing calls.${lastGood}`,
      };
    }
    case 'late':
      return {
        tone: 'warn',
        text: newest
          ? `${board.city} data is running late: the newest call is ${newest} old. The agency's feed may be delayed.`
          : `${board.city} data is running late.`,
      };
    case 'ok':
      return {
        tone: 'ok',
        text: newest
          ? `Up to date with the feed. Newest call: ${newest} ago.`
          : 'Up to date with the feed.',
      };
  }
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

/** Time of day in the board's own time zone, with the date when it is not the same local day. */
export function formatCallTime(iso: string, timeZone: string, now: Date): string {
  const sameDay =
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(iso)) ===
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
  const key = `${timeZone}|${sameDay}`;
  let formatter = timeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      ...(sameDay ? {} : { month: 'short', day: 'numeric' }),
    });
    timeFormatters.set(key, formatter);
  }
  return formatter.format(new Date(iso));
}

export function formatHourRange(hour: number): string {
  const label = (h: number) => {
    const normalized = h % 24;
    const suffix = normalized < 12 ? 'AM' : 'PM';
    return `${normalized % 12 === 0 ? 12 : normalized % 12} ${suffix}`;
  };
  return `${label(hour)}–${label(hour + 1)}`;
}
