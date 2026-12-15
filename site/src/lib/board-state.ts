import type { Call, CallCategory } from '../../../src/shared/types';

/** Newest first; ties broken by id so the order is stable across renders. */
export function compareCalls(a: Call, b: Call): number {
  if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Merges pushed or refetched calls into what is on screen. Incoming versions win, so a
 * corrected call replaces the original in place rather than appearing twice.
 */
export function mergeCalls(
  current: readonly Call[],
  incoming: readonly Call[],
  limit: number,
): Call[] {
  const byId = new Map(current.map((call) => [call.id, call]));
  for (const call of incoming) byId.set(call.id, call);
  return [...byId.values()].sort(compareCalls).slice(0, limit);
}

/** Ids in `incoming` that were not already on screen, for highlighting arrivals. */
export function newCallIds(current: readonly Call[], incoming: readonly Call[]): Set<string> {
  const known = new Set(current.map((call) => call.id));
  return new Set(incoming.filter((call) => !known.has(call.id)).map((call) => call.id));
}

export function filterCalls(calls: readonly Call[], hidden: ReadonlySet<CallCategory>): Call[] {
  if (hidden.size === 0) return [...calls];
  return calls.filter((call) => !hidden.has(call.category));
}

export function countByCategory(calls: readonly Call[]): Map<CallCategory, number> {
  const counts = new Map<CallCategory, number>();
  for (const call of calls) counts.set(call.category, (counts.get(call.category) ?? 0) + 1);
  return counts;
}
