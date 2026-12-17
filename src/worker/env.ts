import type { BoardHub } from './hub';

export interface Env {
  DB: D1Database;
  BOARD_HUB: DurableObjectNamespace<BoardHub>;
  ASSETS: Fetcher;
  /** Enables /__dev/* routes on loopback hosts. Only "true" in the local e2e environment. */
  DEV_ROUTES?: string;
  /** Optional Socrata app token. Feeds work without it, with stricter shared rate limits. */
  SOCRATA_APP_TOKEN?: string;
  /** Per-client limit on API reads. Absent in the local e2e environment. */
  API_LIMITER?: RateLimit;
  /** Per-client limit on opening live connections. Absent in the local e2e environment. */
  LIVE_LIMITER?: RateLimit;
}
