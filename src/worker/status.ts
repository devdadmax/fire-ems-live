import type { Board } from '../shared/boards';
import type { FeedState, FeedStatus } from '../shared/types';

export interface FeedStatusRow {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  newestCallAt: string | null;
}

/** After this many failed polls in a row the board says the feed is down, not just slow. */
export const FAILING_AFTER = 3;

const MINUTE = 60_000;

export function feedState(board: Board, row: FeedStatusRow, now: Date): FeedState {
  if (row.consecutiveFailures >= FAILING_AFTER) return 'failing';
  if (!row.lastSuccessAt) return row.lastAttemptAt ? 'failing' : 'pending';

  // A cron that stopped running looks like a healthy feed with old data; catch it explicitly.
  const sinceSuccess = now.getTime() - Date.parse(row.lastSuccessAt);
  if (sinceSuccess > (board.pollIntervalMinutes * 3 + 5) * MINUTE) return 'late';

  if (row.newestCallAt) {
    const lag = now.getTime() - Date.parse(row.newestCallAt);
    if (lag > board.staleAfterMinutes * MINUTE) return 'late';
  }
  return 'ok';
}

export function toFeedStatus(board: Board, row: FeedStatusRow, now: Date): FeedStatus {
  return {
    board: board.id,
    state: feedState(board, row, now),
    lastAttemptAt: row.lastAttemptAt,
    lastSuccessAt: row.lastSuccessAt,
    lastError: row.lastError,
    consecutiveFailures: row.consecutiveFailures,
    newestCallAt: row.newestCallAt,
    lagMinutes: row.newestCallAt
      ? Math.max(0, Math.round((now.getTime() - Date.parse(row.newestCallAt)) / MINUTE))
      : null,
    checkedAt: now.toISOString(),
  };
}

export function isDue(board: Board, lastAttemptAt: string | null, now: Date): boolean {
  if (!lastAttemptAt) return true;
  // One minute of slack so a cron that fires a few seconds early still counts.
  const elapsed = now.getTime() - Date.parse(lastAttemptAt);
  return elapsed >= (board.pollIntervalMinutes - 1) * MINUTE;
}
