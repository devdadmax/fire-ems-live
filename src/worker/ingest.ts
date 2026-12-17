import { classifyCallType } from '../shared/call-types';
import type { Call, FeedStatus, LiveMessage } from '../shared/types';
import {
  pruneCalls,
  readFeedStatus,
  readStoredSummary,
  recordFailure,
  recordSuccess,
  storeSummary,
  upsertCalls,
  weeklySummary,
  type StoredFeedStatus,
  type UpsertResult,
} from './db';
import type { Env } from './env';
import { protectLocation } from './privacy';
import { ADAPTERS } from './sources';
import type { SourceAdapter, SourceRecord } from './sources/types';
import { isDue, toFeedStatus } from './status';
import { localToUtc } from './time';

export const RETENTION_DAYS = 30;
/** Most calls pushed to viewers per poll; a board only shows the newest ones anyway. */
const MAX_BROADCAST = 200;
const BROADCAST_CHUNK = 100;
/**
 * The weekly summary scans a board's whole week, so it is recomputed at most this often, and
 * only when the board's calls changed since the last run.
 */
export const SUMMARY_REFRESH_MINUTES = 60;

export interface IngestDeps {
  fetch: typeof fetch;
  now: () => Date;
}

export interface IngestReport {
  board: string;
  ok: boolean;
  fetched: number;
  rejected: number;
  inserted: number;
  updated: number;
  unchanged: number;
  error?: string;
}

export function toCall(board: string, timeZone: string, record: SourceRecord): Call {
  const { typeSlug, category } = classifyCallType(board, record.rawType);
  const location = protectLocation(category, {
    address: record.address,
    lat: record.lat,
    lon: record.lon,
  });
  return {
    id: `${board}:${record.sourceId}`,
    board,
    sourceId: record.sourceId,
    receivedAt: localToUtc(record.receivedLocal, timeZone).toISOString(),
    receivedLocal: record.receivedLocal,
    rawType: record.rawType,
    typeSlug,
    category,
    address: location.address || 'Location not published',
    lat: location.lat,
    lon: location.lon,
    units: record.units,
    // Filled in from the database on upsert.
    firstSeenAt: '',
    updatedAt: '',
  };
}

async function publish(env: Env, board: string, message: LiveMessage): Promise<void> {
  try {
    const hub = env.BOARD_HUB.get(env.BOARD_HUB.idFromName(board));
    await hub.publish(message);
  } catch (error) {
    // Viewers miss a push but the data is stored; their next snapshot fetch catches up.
    console.error(JSON.stringify({ event: 'publish_failed', board, error: String(error) }));
  }
}

async function broadcast(
  env: Env,
  board: string,
  result: UpsertResult,
  status: FeedStatus,
): Promise<void> {
  const changed = [...result.inserted, ...result.updated]
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    .slice(0, MAX_BROADCAST);
  for (let i = 0; i < changed.length; i += BROADCAST_CHUNK) {
    await publish(env, board, {
      type: 'calls',
      board,
      calls: changed.slice(i, i + BROADCAST_CHUNK),
    });
  }
  await publish(env, board, { type: 'status', board, status });
}

async function currentStatus(env: Env, adapter: SourceAdapter, now: Date): Promise<FeedStatus> {
  return toFeedStatus(adapter.board, await readFeedStatus(env.DB, adapter.board.id), now);
}

async function fail(
  env: Env,
  adapter: SourceAdapter,
  now: Date,
  error: unknown,
): Promise<IngestReport> {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const board = adapter.board.id;
  console.error(JSON.stringify({ event: 'ingest_failed', board, error: message }));
  await recordFailure(env.DB, board, now, message);
  await publish(env, board, {
    type: 'status',
    board,
    status: await currentStatus(env, adapter, now),
  });
  return {
    board,
    ok: false,
    fetched: 0,
    rejected: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    error: message,
  };
}

/** Recomputes and stores a board's weekly summary when it is missing or due. */
export async function refreshSummary(
  env: Env,
  board: string,
  stored: StoredFeedStatus,
  now: Date,
): Promise<boolean> {
  const current = await readStoredSummary(env.DB, board);
  if (current) {
    if (current.callsVersion === stored.callsChangedAt) return false;
    const age = now.getTime() - Date.parse(current.computedAt);
    if (age < SUMMARY_REFRESH_MINUTES * 60_000) return false;
  }
  const summary = await weeklySummary(env.DB, board, now, stored.newestCallAt);
  await storeSummary(env.DB, board, {
    summary,
    computedAt: now.toISOString(),
    callsVersion: stored.callsChangedAt,
  });
  return true;
}

/** Validates, normalizes, stores and broadcasts a payload that has already been fetched. */
export async function ingestPayload(
  env: Env,
  adapter: SourceAdapter,
  payload: unknown,
  now: Date,
): Promise<IngestReport> {
  const board = adapter.board.id;
  try {
    const parsed = adapter.parse(payload);
    const calls = adapter
      .normalize(parsed.rows)
      .map((record) => toCall(board, adapter.board.timeZone, record));
    const result = await upsertCalls(env.DB, calls, now);
    const counts = {
      fetched: parsed.rows.length + parsed.rejected,
      rejected: parsed.rejected,
      inserted: result.inserted.length,
      updated: result.updated.length,
    };
    await recordSuccess(env.DB, board, now, counts);
    const stored = await readFeedStatus(env.DB, board);
    try {
      await refreshSummary(env, board, stored, now);
    } catch (error) {
      // The calls are stored; a stale summary must not mark the feed as failing.
      console.error(JSON.stringify({ event: 'summary_failed', board, error: String(error) }));
    }
    await broadcast(env, board, result, toFeedStatus(adapter.board, stored, now));
    console.log(JSON.stringify({ event: 'ingest_ok', board, ...counts }));
    return { board, ok: true, ...counts, unchanged: result.unchanged };
  } catch (error) {
    return fail(env, adapter, now, error);
  }
}

export async function ingestBoard(
  env: Env,
  adapter: SourceAdapter,
  deps: IngestDeps,
): Promise<IngestReport> {
  const now = deps.now();
  let payload: unknown;
  try {
    const { newestCallAt } = await readFeedStatus(env.DB, adapter.board.id);
    payload = await adapter.fetchRows({
      fetch: deps.fetch,
      now,
      newestStoredAt: newestCallAt,
      appToken: env.SOCRATA_APP_TOKEN,
    });
  } catch (error) {
    return fail(env, adapter, now, error);
  }
  return ingestPayload(env, adapter, payload, now);
}

/** Cron entry point: prunes old calls, then polls every feed that is due. */
export async function runScheduledIngest(
  env: Env,
  deps: IngestDeps,
  adapters: readonly SourceAdapter[] = ADAPTERS,
): Promise<IngestReport[]> {
  const now = deps.now();
  await pruneCalls(env.DB, new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000));

  const due: SourceAdapter[] = [];
  for (const adapter of adapters) {
    const { lastAttemptAt, consecutiveFailures } = await readFeedStatus(env.DB, adapter.board.id);
    // A failing feed is retried less and less often rather than hit on every run.
    if (isDue(adapter.board, lastAttemptAt, now, consecutiveFailures)) due.push(adapter);
  }
  // Feeds are independent; one slow or broken city must not hold up the others.
  return Promise.all(due.map((adapter) => ingestBoard(env, adapter, deps)));
}
