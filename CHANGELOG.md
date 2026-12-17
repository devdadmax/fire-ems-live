# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

Preparation for the public deployment at https://fire.hardenwallace.dev.

### Added

- Production Wrangler config: custom domain `fire.hardenwallace.dev`, no `workers.dev` or preview
  URLs, and the Worker runs first only for `/api/*`.
- Security headers on every page (`_headers`) and API response: a Content Security Policy without
  `unsafe-inline`, `frame-ancestors 'none'`, `nosniff`, Referrer-Policy and Permissions-Policy.
- Per-client rate limits on the API and on opening live connections, and at most 8 live
  connections per address on each board.
- Open Graph and Twitter card tags with a static image, and a footer credit linking to the project
  page and the source repository.
- `pnpm run deploy`, `pnpm db:migrate:remote` and a deployment guide with a free plan budget.
- Tests that count D1 rows read and written per request and per poll, and tests for the
  production config, caching, rate limits, headers and canonical URLs.

### Changed

- Canonical URLs, the sitemap, robots.txt and JSON-LD use https://fire.hardenwallace.dev by
  default.
- Call lists are cached at the edge under the time the board's calls last changed.
- The weekly summary is computed in one pass by ingest, at most hourly and only after calls
  changed, and stored; serving it reads one row.
- A failing feed is retried with exponential backoff, up to eight poll intervals.
- Ingest uses cached time zone offsets and a fast synchronous change fingerprint, and reads San
  Francisco in pages of 2,000 rows, to stay within the free plan's CPU time per cron run.

### Removed

- The API's `Access-Control-Allow-Origin: *` header.
- `/__dev` routes outside the local end-to-end environment.

## [0.1.0] - 2026-12-14

### Added

- Boards for Seattle Fire (Seattle Real Time Fire 911 Calls) and San Francisco Fire/EMS
  (Dispatched Calls for Service), read from the public Socrata APIs without keys.
- Source adapter interface with Zod contract validation, normalization and per-city polling.
- D1 storage with content-hash de-duplication, in-place corrections, feed health tracking and
  30-day retention.
- `BoardHub` Durable Object that fans new and corrected calls out to browsers over hibernatable
  WebSockets.
- Feed health on every board: up to date, late or not responding.
- Weekly summary per board: calls by local hour of day, call mix and top call types.
- Astro site served as Workers static assets: home, one page per board, 16 call type explainers,
  about page with sources and licenses, sitemap and robots.txt.
- Block-level locations for medical and unclassified calls.
- Unit, contract and integration tests in the Workers runtime, Playwright end-to-end tests, and a
  GitHub Actions workflow running lint, typecheck and all tests.
