# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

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
