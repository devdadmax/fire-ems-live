export const CALL_CATEGORIES = [
  'medical',
  'fire',
  'alarm',
  'vehicle',
  'rescue',
  'hazard',
  'service',
  'other',
] as const;

export type CallCategory = (typeof CALL_CATEGORIES)[number];

/** One dispatched call, normalized across sources. Times are UTC ISO-8601. */
export interface Call {
  /** `${board}:${sourceId}`; stable across polls, so it doubles as the dedupe key. */
  id: string;
  board: string;
  /** The agency's own incident or call number. */
  sourceId: string;
  receivedAt: string;
  /** Wall-clock time in the board's time zone, as the agency published it. */
  receivedLocal: string;
  /** Call type exactly as the agency published it. */
  rawType: string;
  /** Explainer page slug, when one exists for this call type. */
  typeSlug: string | null;
  category: CallCategory;
  /** Block-level for medical calls; otherwise as published. */
  address: string;
  lat: number | null;
  lon: number | null;
  /** Units assigned, when the source publishes them. */
  units: string[];
  firstSeenAt: string;
  updatedAt: string;
}

export type FeedState = 'ok' | 'late' | 'failing' | 'pending';

export interface FeedStatus {
  board: string;
  state: FeedState;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  newestCallAt: string | null;
  /** Minutes between now and the newest call, or null if there are no calls yet. */
  lagMinutes: number | null;
  checkedAt: string;
}

export interface WeeklySummary {
  board: string;
  from: string;
  to: string;
  /** Earliest stored call inside the window; later than `from` while history is still filling in. */
  earliestCallAt: string | null;
  totalCalls: number;
  /** 24 entries, index = hour of day in the board's local time. */
  byHour: number[];
  byCategory: { category: CallCategory; count: number }[];
  topTypes: { rawType: string; typeSlug: string | null; count: number }[];
}

export type LiveMessage =
  | { type: 'calls'; board: string; calls: Call[] }
  | { type: 'status'; board: string; status: FeedStatus };
