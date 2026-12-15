import type { Board } from '../../shared/boards';

export interface FetchContext {
  fetch: typeof fetch;
  now: Date;
  /** Receive time (UTC ISO) of the newest call already stored for this board, if any. */
  newestStoredAt: string | null;
  appToken?: string | undefined;
}

/** A source's record after validation and merging, before classification and privacy rules. */
export interface SourceRecord {
  sourceId: string;
  receivedLocal: string;
  rawType: string;
  address: string;
  lat: number | null;
  lon: number | null;
  units: string[];
}

export interface ParseResult<Row> {
  rows: Row[];
  rejected: number;
  /** A few human-readable validation problems, for logs and the status endpoint. */
  issues: string[];
}

/**
 * Everything that differs between agency feeds lives behind this interface. Adding a city
 * means adding a Board entry, an adapter and a recorded fixture; the pipeline stays the same.
 */
export interface SourceAdapter<Row = unknown> {
  board: Board;
  fetchRows(ctx: FetchContext): Promise<unknown>;
  /** Validates the payload. Throws FeedContractError if the feed's format has changed. */
  parse(payload: unknown): ParseResult<Row>;
  /** Maps validated rows to records, merging rows that describe the same call. */
  normalize(rows: Row[]): SourceRecord[];
}
