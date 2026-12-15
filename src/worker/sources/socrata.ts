import { isLocalTimestamp } from '../time';
import { FeedHttpError } from './errors';

export const USER_AGENT = 'fire-ems-live/0.1';
const TIMEOUT_MS = 20_000;

export interface SocrataQuery {
  domain: string;
  dataset: string;
  select: readonly string[];
  /** Column compared against `since`; must be a floating timestamp column. */
  timeColumn: string;
  since: string;
  order: string;
  limit: number;
}

export function buildSocrataUrl(query: SocrataQuery): URL {
  if (!isLocalTimestamp(query.since)) {
    throw new RangeError(`Refusing to build a query with an unexpected timestamp: ${query.since}`);
  }
  const url = new URL(`https://${query.domain}/resource/${query.dataset}.json`);
  url.searchParams.set('$select', query.select.join(','));
  url.searchParams.set('$where', `${query.timeColumn} > '${query.since}'`);
  url.searchParams.set('$order', query.order);
  url.searchParams.set('$limit', String(query.limit));
  return url;
}

export async function fetchSocrata(
  fetchFn: typeof fetch,
  query: SocrataQuery,
  appToken?: string,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': USER_AGENT,
  };
  if (appToken) headers['X-App-Token'] = appToken;

  const response = await fetchFn(buildSocrataUrl(query), {
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new FeedHttpError(
      `${query.domain}/${query.dataset} responded ${response.status}`,
      response.status,
    );
  }
  return response.json();
}

/** Coerces Socrata's numeric strings; blank or out-of-range values become null. */
export function toCoordinate(value: string | number | undefined, limit: number): number | null {
  if (value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > limit) return null;
  return n;
}
