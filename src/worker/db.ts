import type { Call, CallCategory, WeeklySummary } from '../shared/types';
import type { FeedStatusRow } from './status';

/** D1 caps bound parameters per statement at 100. */
const ID_CHUNK = 90;
const BATCH_CHUNK = 50;

interface CallRow {
  id: string;
  board: string;
  source_id: string;
  received_at: string;
  received_local: string;
  raw_type: string;
  type_slug: string | null;
  category: CallCategory;
  address: string;
  lat: number | null;
  lon: number | null;
  units: string;
  first_seen_at: string;
  updated_at: string;
}

const CALL_COLUMNS =
  'id, board, source_id, received_at, received_local, raw_type, type_slug, category, address, lat, lon, units, first_seen_at, updated_at';

function rowToCall(row: CallRow): Call {
  return {
    id: row.id,
    board: row.board,
    sourceId: row.source_id,
    receivedAt: row.received_at,
    receivedLocal: row.received_local,
    rawType: row.raw_type,
    typeSlug: row.type_slug,
    category: row.category,
    address: row.address,
    lat: row.lat,
    lon: row.lon,
    units: JSON.parse(row.units) as string[],
    firstSeenAt: row.first_seen_at,
    updatedAt: row.updated_at,
  };
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * 64-bit fingerprint of the fields an agency might correct after first publishing a call. It only
 * has to notice changes to one call between polls, so a fast synchronous hash (cyrb53's mixing,
 * widened to 64 bits) is plenty, and keeps ingest within the free plan's CPU time.
 */
export function contentHash(call: Call): string {
  const material = JSON.stringify([
    call.receivedAt,
    call.rawType,
    call.address,
    call.lat,
    call.lon,
    call.units,
  ]);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < material.length; i++) {
    const ch = material.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export interface UpsertResult {
  inserted: Call[];
  updated: Call[];
  unchanged: number;
}

/**
 * Inserts new calls and rewrites calls whose published details changed. Unchanged calls are
 * skipped entirely, so re-reading an overlap window on every poll costs one SELECT.
 */
export async function upsertCalls(
  db: D1Database,
  calls: readonly Call[],
  now: Date,
): Promise<UpsertResult> {
  const existing = new Map<string, { hash: string; firstSeenAt: string }>();
  for (const ids of chunk(
    calls.map((c) => c.id),
    ID_CHUNK,
  )) {
    const placeholders = ids.map(() => '?').join(',');
    const { results } = await db
      .prepare(`SELECT id, content_hash, first_seen_at FROM calls WHERE id IN (${placeholders})`)
      .bind(...ids)
      .all<{ id: string; content_hash: string; first_seen_at: string }>();
    for (const row of results) {
      existing.set(row.id, { hash: row.content_hash, firstSeenAt: row.first_seen_at });
    }
  }

  const stamp = now.toISOString();
  const inserted: Call[] = [];
  const updated: Call[] = [];
  const statements: D1PreparedStatement[] = [];
  let unchanged = 0;

  const upsert = db.prepare(
    `INSERT INTO calls (${CALL_COLUMNS}, content_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       received_at = excluded.received_at,
       received_local = excluded.received_local,
       raw_type = excluded.raw_type,
       type_slug = excluded.type_slug,
       category = excluded.category,
       address = excluded.address,
       lat = excluded.lat,
       lon = excluded.lon,
       units = excluded.units,
       content_hash = excluded.content_hash,
       updated_at = excluded.updated_at`,
  );

  for (const call of calls) {
    const hash = contentHash(call);
    const prior = existing.get(call.id);
    if (prior?.hash === hash) {
      unchanged++;
      continue;
    }
    const stored: Call = { ...call, firstSeenAt: prior?.firstSeenAt ?? stamp, updatedAt: stamp };
    (prior ? updated : inserted).push(stored);
    statements.push(
      upsert.bind(
        stored.id,
        stored.board,
        stored.sourceId,
        stored.receivedAt,
        stored.receivedLocal,
        stored.rawType,
        stored.typeSlug,
        stored.category,
        stored.address,
        stored.lat,
        stored.lon,
        JSON.stringify(stored.units),
        stored.firstSeenAt,
        stored.updatedAt,
        hash,
      ),
    );
  }

  for (const batch of chunk(statements, BATCH_CHUNK)) await db.batch(batch);
  return { inserted, updated, unchanged };
}

export async function listRecentCalls(
  db: D1Database,
  board: string,
  limit: number,
): Promise<Call[]> {
  const { results } = await db
    .prepare(
      `SELECT ${CALL_COLUMNS} FROM calls WHERE board = ? ORDER BY received_at DESC, id DESC LIMIT ?`,
    )
    .bind(board, limit)
    .all<CallRow>();
  return results.map(rowToCall);
}

export async function newestCallAt(db: D1Database, board: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT MAX(received_at) AS newest FROM calls WHERE board = ?')
    .bind(board)
    .first<{ newest: string | null }>();
  return row?.newest ?? null;
}

export interface StoredFeedStatus extends FeedStatusRow {
  /** When this board's stored calls last changed; null until the first stored call. */
  callsChangedAt: string | null;
}

/** One round trip; both lookups are single-row index reads. */
export async function readFeedStatus(db: D1Database, board: string): Promise<StoredFeedStatus> {
  const [status, newest] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT last_attempt_at, last_success_at, last_error, consecutive_failures, calls_changed_at
         FROM feed_status WHERE board = ?`,
      )
      .bind(board),
    db.prepare('SELECT MAX(received_at) AS newest FROM calls WHERE board = ?').bind(board),
  ]);
  const row = status?.results[0] as
    | {
        last_attempt_at: string | null;
        last_success_at: string | null;
        last_error: string | null;
        consecutive_failures: number;
        calls_changed_at: string | null;
      }
    | undefined;
  return {
    lastAttemptAt: row?.last_attempt_at ?? null,
    lastSuccessAt: row?.last_success_at ?? null,
    lastError: row?.last_error ?? null,
    consecutiveFailures: row?.consecutive_failures ?? 0,
    newestCallAt: (newest?.results[0]?.['newest'] as string | null | undefined) ?? null,
    callsChangedAt: row?.calls_changed_at ?? null,
  };
}

export interface PollCounts {
  fetched: number;
  rejected: number;
  inserted: number;
  updated: number;
}

export async function recordSuccess(
  db: D1Database,
  board: string,
  now: Date,
  counts: PollCounts,
): Promise<void> {
  const stamp = now.toISOString();
  await db
    .prepare(
      `INSERT INTO feed_status (board, last_attempt_at, last_success_at, consecutive_failures,
         last_fetched, last_rejected, last_inserted, last_updated, calls_changed_at)
       VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)
       ON CONFLICT (board) DO UPDATE SET
         last_attempt_at = excluded.last_attempt_at,
         last_success_at = excluded.last_success_at,
         consecutive_failures = 0,
         last_fetched = excluded.last_fetched,
         last_rejected = excluded.last_rejected,
         last_inserted = excluded.last_inserted,
         last_updated = excluded.last_updated,
         calls_changed_at = COALESCE(excluded.calls_changed_at, feed_status.calls_changed_at)`,
    )
    .bind(
      board,
      stamp,
      stamp,
      counts.fetched,
      counts.rejected,
      counts.inserted,
      counts.updated,
      counts.inserted + counts.updated > 0 ? stamp : null,
    )
    .run();
}

export async function recordFailure(
  db: D1Database,
  board: string,
  now: Date,
  error: string,
): Promise<void> {
  const stamp = now.toISOString();
  await db
    .prepare(
      `INSERT INTO feed_status (board, last_attempt_at, last_error, last_error_at, consecutive_failures)
       VALUES (?, ?, ?, ?, 1)
       ON CONFLICT (board) DO UPDATE SET
         last_attempt_at = excluded.last_attempt_at,
         last_error = excluded.last_error,
         last_error_at = excluded.last_error_at,
         consecutive_failures = feed_status.consecutive_failures + 1`,
    )
    .bind(board, stamp, error.slice(0, 500), stamp)
    .run();
}

export async function pruneCalls(db: D1Database, olderThan: Date): Promise<number> {
  const result = await db
    .prepare('DELETE FROM calls WHERE received_at < ?')
    .bind(olderThan.toISOString())
    .run();
  return result.meta.changes;
}

const SUMMARY_DAYS = 7;

/**
 * Seven days ending at the newest stored call rather than at "now", so boards fed by
 * daily-published datasets still get a full week instead of six days and a gap.
 */
export async function weeklySummary(
  db: D1Database,
  board: string,
  now: Date,
  /** The board's newest stored call, when the caller has already read it. */
  knownNewest?: string | null,
): Promise<WeeklySummary> {
  const newest = knownNewest === undefined ? await newestCallAt(db, board) : knownNewest;
  const to = newest ? new Date(Date.parse(newest) + 1000) : now;
  const from = new Date(to.getTime() - SUMMARY_DAYS * 24 * 60 * 60 * 1000);
  const range = [board, from.toISOString(), to.toISOString()] as const;
  const where = 'board = ? AND received_at >= ? AND received_at < ?';

  // One indexed range scan grouped finely enough to derive every figure below.
  const { results } = await db
    .prepare(
      `SELECT CAST(substr(received_local, 12, 2) AS INTEGER) AS hour, category, raw_type,
              MAX(type_slug) AS type_slug, COUNT(*) AS n, MIN(received_at) AS earliest
       FROM calls WHERE ${where}
       GROUP BY hour, category, raw_type`,
    )
    .bind(...range)
    .all<{
      hour: number;
      category: CallCategory;
      raw_type: string;
      type_slug: string | null;
      n: number;
      earliest: string;
    }>();

  const byHour = Array.from({ length: 24 }, () => 0);
  const categories = new Map<CallCategory, number>();
  const types = new Map<string, { typeSlug: string | null; count: number }>();
  let earliestCallAt: string | null = null;
  for (const row of results) {
    const count = Number(row.n);
    const hour = Number(row.hour);
    if (hour >= 0 && hour < 24) byHour[hour] = (byHour[hour] ?? 0) + count;
    categories.set(row.category, (categories.get(row.category) ?? 0) + count);
    const type = types.get(row.raw_type) ?? { typeSlug: null, count: 0 };
    type.count += count;
    if (row.type_slug && (!type.typeSlug || row.type_slug > type.typeSlug)) {
      type.typeSlug = row.type_slug;
    }
    types.set(row.raw_type, type);
    if (!earliestCallAt || row.earliest < earliestCallAt) earliestCallAt = row.earliest;
  }

  // Ties are broken in binary order, as SQLite's ORDER BY would.
  const byCount = <T extends { count: number }>(a: [string, T], b: [string, T]) =>
    b[1].count - a[1].count || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const byCategory = [...categories]
    .map(([category, count]): [string, { count: number }] => [category, { count }])
    .sort(byCount)
    .map(([category, { count }]) => ({ category: category as CallCategory, count }));

  return {
    board,
    from: from.toISOString(),
    to: to.toISOString(),
    earliestCallAt,
    totalCalls: byCategory.reduce((sum, row) => sum + row.count, 0),
    byHour,
    byCategory,
    topTypes: [...types]
      .sort(byCount)
      .slice(0, 10)
      .map(([rawType, { typeSlug, count }]) => ({ rawType, typeSlug, count })),
  };
}

export interface StoredSummary {
  summary: WeeklySummary;
  computedAt: string;
  callsVersion: string | null;
}

export async function readStoredSummary(
  db: D1Database,
  board: string,
): Promise<StoredSummary | null> {
  const row = await db
    .prepare('SELECT computed_at, calls_version, body FROM summaries WHERE board = ?')
    .bind(board)
    .first<{ computed_at: string; calls_version: string | null; body: string }>();
  if (!row) return null;
  return {
    summary: JSON.parse(row.body) as WeeklySummary,
    computedAt: row.computed_at,
    callsVersion: row.calls_version,
  };
}

export async function storeSummary(
  db: D1Database,
  board: string,
  stored: StoredSummary,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO summaries (board, computed_at, calls_version, body) VALUES (?, ?, ?, ?)
       ON CONFLICT (board) DO UPDATE SET
         computed_at = excluded.computed_at,
         calls_version = excluded.calls_version,
         body = excluded.body`,
    )
    .bind(board, stored.computedAt, stored.callsVersion, JSON.stringify(stored.summary))
    .run();
}
