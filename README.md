# Fire/EMS Live

**Live at <https://fire.hardenwallace.dev>** · [Project notes](https://hardenwallace.dev/projects/fire-ems-live)

A real-time board of fire and EMS calls built from public, keyless open 911 data. Each city gets
its own page, and each call type gets a plain-English explainer, such as what separates an
"Aid Response" from a "Medic Response".

> **Not for emergencies. If you need help, call 911.** This is an unofficial project. It
> republishes what agencies already publish, and that data may be delayed, incomplete or later
> corrected.

## Why

Several US cities publish their fire department dispatches as open data, some within minutes.
The raw feeds are hard to read: every city has its own schema, its own call type vocabulary and
its own update schedule. This project normalizes them into one format, pushes new calls to
connected browsers, and explains the jargon.

It is also an exercise in the unglamorous parts of ingestion: messy feeds, inconsistent codes,
duplicate rows, late corrections and feeds that quietly stop updating.

## What v0.1 does

- **Two boards.** Seattle Fire (near real time) and San Francisco Fire/EMS (published daily, so
  it is a recent-calls board rather than a live one).
- **Scheduled ingestion** on a Workers cron, with a source adapter per city, contract validation,
  normalization, de-duplication and correction handling.
- **Live updates** over WebSockets from a Durable Object per board.
- **Feed health** on every board: it says when a city's data is late or the feed is not
  responding, instead of silently showing old calls.
- **Weekly summary** per board: calls by hour of day and call mix, computed from stored calls.
- **Static pages** for each board and for 16 call type explainers, with JSON-LD, Open Graph and
  Twitter cards, a sitemap and robots.txt.
- **Built to run on the Workers Free plan**: pages are free static assets, the API is cached and
  rate limited, and each poll stays small. See [Free plan budget](#free-plan-budget).

## Data sources

| Board         | Dataset                                                                                                                                                                 | Publisher                                 | License                                                                                        | Publisher's schedule |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------- |
| Seattle       | [Seattle Real Time Fire 911 Calls](https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj) (`kzjm-xkqj`)                                     | City of Seattle                           | Public Domain (as listed on the dataset)                                                       | Every 5 minutes      |
| San Francisco | [Fire Department and EMS Dispatched Calls for Service](https://data.sfgov.org/Public-Safety/Fire-Department-and-Emergency-Medical-Services-Dis/nuek-vuh3) (`nuek-vuh3`) | City and County of San Francisco (DataSF) | [ODC Public Domain Dedication and License 1.0](https://opendatacommons.org/licenses/pddl/1-0/) | Daily                |

Both are Socrata datasets read through the public SODA API without an API key. Licenses are as
shown in each dataset's metadata when this was written; check them again before deploying. Every
board page links to its source dataset and shows the publisher and license. Requests identify
themselves with the generic user agent `fire-ems-live/0.1`. A Socrata app token can be supplied
as the `SOCRATA_APP_TOKEN` secret for higher rate limits, but nothing requires one.

Austin was on the original list. A search of the Austin open data catalog found historical Austin
Fire Department incident datasets but no real-time dispatch feed, so it is not included.

## Ground rules

- Republish only what the agency already publishes, and link to the source dataset.
- **Medical calls are shown at block level only.** "913 S Jackson St" becomes "900 block of S
  Jackson St", and coordinates are rounded to three decimal places (about 100 m). Calls whose type
  cannot be classified get the same treatment, so an unknown code fails safe.
- Only the generalized location is stored; the exact address of a medical call never reaches D1.
- No police feeds.
- No speculation. A call type is what the call was dispatched as. Explainers describe what a type
  usually means and say so when a feed's suffixes or variants are undocumented.
- A "not for emergencies, call 911" notice on every page.

## Architecture

```
            Workers cron (*/5)
                   │
                   ▼
        runScheduledIngest()  ── polls each board when due (Seattle 5 min, SF 60 min)
                   │
     ┌─────────────┴──────────────┐
     ▼                            ▼
 seattleAdapter            sanFranciscoAdapter        SourceAdapter: fetchRows → parse → normalize
     │                            │
     └─────────────┬──────────────┘
                   ▼
 toCall(): classify call type → block-level privacy → local time to UTC
                   │
                   ▼
 D1  calls (upsert by content hash) · feed_status (health per board) · summaries (weekly, hourly)
                   │ inserted/updated calls + status
                   ▼
 BoardHub Durable Object, one per board ── hibernatable WebSockets ──► browsers
                                                                        ▲
 Astro static pages (Workers Static Assets) + /api/* on the same Worker ┘
```

One Worker serves everything: static Astro output as assets, `/api/*` routes, the cron handler
and the Durable Object class. Only `/api/*` runs the Worker; every page, script, stylesheet and
image is served straight from Workers static assets.

| Path                           | What it does                                                         |
| ------------------------------ | -------------------------------------------------------------------- |
| `src/shared/boards.ts`         | Board metadata: dataset, license, time zone, poll and stale settings |
| `src/shared/call-types.ts`     | Call type catalog: published aliases per board, categories           |
| `src/worker/sources/`          | Source adapter interface, Socrata client, per-city adapters          |
| `src/worker/ingest.ts`         | The pipeline: fetch, validate, normalize, store, broadcast           |
| `src/worker/db.ts`             | D1 queries: upsert with change detection, status, weekly summary     |
| `src/worker/status.ts`         | Feed health rules (`ok`, `late`, `failing`, `pending`)               |
| `src/worker/hub.ts`            | `BoardHub` Durable Object for live fan-out                           |
| `src/worker/api.ts`            | HTTP API                                                             |
| `site/src/pages/`              | Astro pages: home, boards, explainers, about, sitemap                |
| `site/src/content/call-types/` | Explainer text, one Markdown file per call type                      |
| `site/src/scripts/board.ts`    | Client: snapshot, WebSocket, filters, summary                        |
| `migrations/`                  | D1 schema                                                            |
| `test/fixtures/`               | Recorded feed payloads used by every test                            |

### Normalized call schema

Every source is mapped to the same shape (`src/shared/types.ts`):

| Field           | Meaning                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| `id`            | `${board}:${sourceId}`; the de-duplication key                                |
| `sourceId`      | The agency's incident or call number                                          |
| `receivedAt`    | When the call was received, UTC ISO-8601                                      |
| `receivedLocal` | The same moment as the agency published it, in the board's time zone          |
| `rawType`       | Call type exactly as published                                                |
| `typeSlug`      | Explainer page, if one exists                                                 |
| `category`      | `medical`, `fire`, `alarm`, `vehicle`, `rescue`, `hazard`, `service`, `other` |
| `address`       | As published, or block-level for medical and unclassified calls               |
| `lat`, `lon`    | As published, or rounded for medical and unclassified calls                   |
| `units`         | Units dispatched, when the source publishes them (San Francisco does)         |
| `firstSeenAt`   | When this board first stored the call                                         |
| `updatedAt`     | When the agency's published details last changed                              |

### API

| Route                              | Returns                                                     |
| ---------------------------------- | ----------------------------------------------------------- |
| `GET /api/boards`                  | All boards with dataset details and feed status             |
| `GET /api/boards/:id`              | One board                                                   |
| `GET /api/boards/:id/calls?limit=` | Newest calls (default 100, max 250) plus feed status        |
| `GET /api/boards/:id/summary`      | Weekly summary: calls by local hour, by category, top types |
| `GET /api/boards/:id/live`         | WebSocket; receives `calls` and `status` messages           |

The API exists for the site's own pages. It sends no CORS headers, so other sites cannot call it
from the browser, and each client address is rate limited (120 reads and 20 live connections a
minute, counted per Cloudflare location; over that it answers `429` with `Retry-After`). For other
uses, read the source datasets directly.

## Design decisions

- **Source adapters behind one interface.** Everything city-specific (query, schema, how rows map
  to calls) lives in an adapter. The pipeline, storage, privacy rules and UI do not change when a
  city is added.
- **Contract validation with a tolerance.** Each adapter validates rows with a Zod schema. A few
  bad rows are skipped and counted; if more than 20% fail, or the payload is not an array, the
  poll fails with a `FeedContractError`, the board shows the feed as failing, and stored calls are
  left alone. A format change fails loudly instead of quietly producing garbage.
- **Watermark plus overlap.** Each poll asks for calls newer than the newest stored call minus an
  overlap window (2 hours for Seattle, 6 for San Francisco), so late corrections to recent calls
  are picked up. Re-reading the overlap is cheap: rows are compared by content hash and unchanged
  calls are not written or broadcast.
- **Corrections update in place.** If an agency changes a call's type, location or units, the
  stored call is updated, `firstSeenAt` is kept, and viewers receive the corrected version.
- **San Francisco's per-unit rows are grouped into calls,** taking call details from the
  first-dispatched unit and listing units in dispatch order.
- **Floating timestamps are converted explicitly.** Socrata publishes local wall-clock times with
  no zone. They are converted with the board's IANA time zone, including the DST edges, and the
  original local time is kept for display and for hour-of-day statistics.
- **Health is per board.** Seattle is "late" when its newest call is over an hour old; San
  Francisco, which publishes daily, gets 48 hours. A board is also "late" if polling itself has
  stopped, and "failing" after three failed polls in a row.
- **A failing feed is retried less often.** Each consecutive failure doubles the wait before the
  next poll, up to eight poll intervals (40 minutes for Seattle, 8 hours for San Francisco). One
  successful poll restores the normal schedule.
- **Snapshot over HTTP, changes over WebSocket.** The Durable Object keeps no call state. Browsers
  load the newest calls from the API and use the socket only for what changed, so a hibernated or
  restarted object loses nothing. Keep-alive pings are answered by the runtime without waking the
  object.
- **The weekly summary ends at the newest stored call**, not at "now", so a daily-published feed
  still gets a full week. The board says when less than a week of history is stored. It is
  computed by ingest in one pass over the week, at most once an hour and only after calls changed,
  and stored; serving it reads one row.
- **Call lists are cached at the edge under a data version.** The key is the time the board's
  calls last changed, so a repeat request costs two single-row reads, a new call is visible
  immediately, and no query string can force a fresh scan. Every page size is cut from one cached
  list of 250.
- **Each poll is kept small.** The Workers Free plan allows 10 ms of CPU per cron run, so time
  zone offsets are cached per quarter hour, calls are fingerprinted with a fast synchronous hash,
  and San Francisco is read in pages of 2,000 rows, oldest first, so a backlog is worked through
  over several polls.
- **Retention is 30 days.** Older calls are pruned on each cron run.

## Running locally

Requirements: Node 22.23 or later and pnpm 10.

```sh
pnpm install
pnpm dev                # builds the site, applies D1 migrations locally, starts wrangler dev on :8811
```

`pnpm dev` uses the production configuration without its custom domain; Cloudflare's own
headers such as `CF-Connecting-IP` are missing locally, so rate limits do not apply.
`wrangler dev` does not run the cron on its own. To poll the real feeds once:

```sh
curl "http://127.0.0.1:8811/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
```

Then open <http://127.0.0.1:8811/live/seattle-fire/>. Trigger the handler again a few minutes
later and new Seattle calls appear on the open page without a reload. This talks to the public
feeds; the tests never do.

Everything runs locally against Miniflare. Nothing in this repository needs a Cloudflare login.

## Testing

```sh
pnpm lint         # ESLint and Prettier
pnpm typecheck    # astro check, then tsc for the site and for the Worker
pnpm test         # Vitest inside the Workers runtime (@cloudflare/vitest-plugin)
pnpm test:e2e     # Playwright against a local wrangler dev on :8811
```

If port 8811 is taken, run the end-to-end tests elsewhere with
`E2E_PORT=8841 E2E_INSPECTOR_PORT=8842 pnpm test:e2e`.

- **Unit tests** cover time zone conversion, block-level privacy, call type classification, feed
  health rules, and the board's client-side merge and formatting logic.
- **Contract tests** run each adapter against a recorded payload from the real feed and check
  that renamed columns, changed timestamp formats and error bodies fail loudly.
- **Integration tests** run the full pipeline against a real local D1 and Durable Object:
  idempotent re-ingest, corrections, contract failures, HTTP failures, the cron scheduler and its
  backoff, retention, the HTTP API, caching, rate limits, response headers and WebSocket fan-out
  with its per-client cap.
- **Budget tests** count the D1 rows each API request and each poll reads and writes, so a change
  that adds a table scan to a hot path or rewrites unchanged calls fails.
- **Config tests** check the production Wrangler config: custom domain only, Worker-first routing
  only for `/api/*`, dev routes off, rate limits declared.
- **End-to-end tests** build the site, start the Worker with a throwaway local database, push the
  recorded fixtures through the real pipeline via an e2e-only route, and check the pages in
  Chromium, including a call arriving on an open board, and check canonical URLs, social cards,
  security headers and that pages run under the Content Security Policy without violations.

Tests never touch the network. Adapters receive `fetch` as a dependency and tests pass a fake that
serves fixtures; any other outbound request from the test runtime gets a 599.

Fixtures are recorded by hand with `pnpm fixtures:record`, which saves recent rows from both feeds
to `test/fixtures/`. Re-record when a feed changes format on purpose, then update the adapter
until the contract tests pass again.

The `/__dev/boards/:id/ingest` route that the e2e tests use only exists when `DEV_ROUTES` is
`"true"`, which is set only in the `e2e` wrangler environment, and only on a loopback host. In
production `/__dev/*` is not routed to the Worker at all.

## Adding a city

1. Find a public, keyless fire or EMS dispatch feed and read its license and terms. No police
   feeds.
2. Add a `Board` to `src/shared/boards.ts`: dataset title, publisher, page URL, license, the
   publisher's stated update schedule, IANA time zone, poll interval and stale threshold.
3. Add an adapter in `src/worker/sources/` implementing `SourceAdapter`: `fetchRows` (use
   `fetchSocrata` for Socrata portals), `parse` (a Zod schema passed to `parseRows`) and
   `normalize` (map to `SourceRecord`, merging rows that describe the same call). Register it in
   `src/worker/sources/index.ts`.
4. Record a fixture and add a contract test next to the existing ones.
5. Add the city's published call type strings as aliases in `src/shared/call-types.ts`. Anything
   not listed falls back to keyword categorization, and anything still unknown is treated as
   `other` and shown at block level.
6. If the city uses a call type that deserves an explainer, add it to the catalog and write
   `site/src/content/call-types/<slug>.md`. The build fails if a catalog entry has no explainer or
   an explainer has no catalog entry.

## Deploying

Production runs at <https://fire.hardenwallace.dev> as a Workers
[custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
on the account that holds the `hardenwallace.dev` zone. `workers.dev` and preview URLs are off.

It needs, on that account: one Worker (`fire-ems-live`) with a cron trigger, one D1 database
(`fire-ems-live`), one Durable Object class (`BoardHub`, SQLite-backed, stores nothing), two
rate limit bindings and the custom domain. There are no required secrets.

One-time setup:

```sh
pnpm install
pnpm exec wrangler login
pnpm exec wrangler d1 create fire-ems-live
# For a deployment of your own, paste the printed database_id into wrangler.jsonc (d1_databases[0]).
pnpm db:migrate:remote      # wrangler d1 migrations apply DB --remote
pnpm run deploy             # astro build, then wrangler deploy
```

`wrangler deploy` creates the DNS record and certificate for `fire.hardenwallace.dev`; it fails if
a DNS record named `fire` already exists in the zone. The cron starts polling within five minutes.
Check it with `curl https://fire.hardenwallace.dev/api/boards`: each board's `status.state` should
move from `pending` to `ok` (or `late` for San Francisco, depending on when the city last
published).

Optional:

- `pnpm exec wrangler secret put SOCRATA_APP_TOKEN` for Socrata's higher per-token rate limits.
  Nothing needs one at this polling rate.
- The rate limit `namespace_id`s (`4101`, `4102`) are shared account-wide: if another Worker on
  the account uses the same ids, they share counters. Change them if so.
- A zone [rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/). See
  below; it is the only free control that runs before the Worker.

Later deploys are `pnpm db:migrate:remote` (when `migrations/` changed) and `pnpm run deploy`.
To deploy a copy elsewhere, change the route in `wrangler.jsonc` and build with
`SITE_URL=https://your-domain pnpm run deploy` so canonical URLs and the sitemap use your domain.

### Free plan budget

The account is on the Workers Free plan and shared with other projects. The limits that matter,
from Cloudflare's pricing pages at the time of writing (each resets at 00:00 UTC):

| Resource                          | Free plan limit (whole account)                    |
| --------------------------------- | -------------------------------------------------- |
| Worker requests                   | 100,000 a day; 10 ms CPU per invocation            |
| Static asset requests             | Free and unlimited                                 |
| D1 rows read / rows written       | 5 million / 100,000 a day; queries fail after that |
| D1 storage                        | 5 GB                                               |
| Durable Object requests / storage | 100,000 a day / 5 GB                               |

**Measured costs.** The budget tests measure D1's own row counts locally against the recorded
fixtures:

| Operation                               | D1 rows read                 | D1 rows written |
| --------------------------------------- | ---------------------------- | --------------- |
| `GET /api/boards`                       | 4                            | 0               |
| `GET /api/boards/:id/calls`, cached     | 2                            | 0               |
| `GET /api/boards/:id/calls`, not cached | about 500                    | 0               |
| `GET /api/boards/:id/summary`           | 1                            | 0               |
| Poll that re-reads unchanged calls      | about 2 per call read        | 1               |
| Each new call stored                    | about 1                      | 4               |
| Each call pruned after 30 days          | about 1                      | 1               |
| Weekly summary recompute                | about 2 per call in the week | 2               |

**Estimate for a day.** Assumptions: call volumes from the recorded fixtures (Seattle 313 calls
in 24 hours; San Francisco 251 calls in 12 hours, so about 500 a day), and 500 page views a day,
all of them board pages (the most expensive kind), every one missing the edge cache. These are
estimates, not measurements of the live site.

| Item                                                   | Worker requests | D1 rows read              | D1 rows written |
| ------------------------------------------------------ | --------------- | ------------------------- | --------------- |
| Cron: 288 runs, Seattle polled each run, SF hourly     | 288             | about 25,000              | about 3,600     |
| Weekly summaries, at most hourly per board             | 0               | at most 275,000           | about 100       |
| Pruning about 800 calls a day                          | 0               | about 800                 | about 800       |
| 500 board page views (calls, summary, live connection) | 1,500           | about 253,000             | 0               |
| **Total**                                              | **about 1,800** | **at most about 555,000** | **about 4,500** |
| Share of the account's free daily limit                | about 2%        | about 11%                 | about 5%        |

The summary line is a ceiling: Seattle's summary is recomputed about hourly (about 106,000 rows),
San Francisco's only after its daily publication changes calls. Home page views cost one Worker
request and four rows; explainer and about pages cost nothing. Each board view also opens one
Durable Object connection, and each poll makes up to two Durable Object calls, so about 1,100
Durable Object requests a day; the object stores no data. D1 holds 30 days of calls, an estimated
25,000 rows.

**What protects the budget**

- Pages, scripts and styles never run the Worker.
- Browsers reuse call lists for 15 seconds and summaries for 5 minutes (`Cache-Control`), and a
  board reloads its call list over HTTP only on load and when its live connection reopens.
- D1 reads per request are small and flat regardless of query strings (see above).
- Per-client rate limits stop one client from looping on D1 or opening many live connections,
  and each board accepts at most 8 live connections per address and 1,000 in total.
- **Not covered by the Worker:** a rate limited request still runs the Worker and counts as a
  request. One client hammering `/api/*` could use up the account's 100,000 daily requests. The
  free plan includes one zone rate limiting rule, which runs before the Worker. A suggested rule:
  _URI path starts with `/api/`_, 10 requests per 10 seconds per IP, block for 10 seconds. A board
  page makes three or four API requests when it opens. The rule applies to the whole
  `hardenwallace.dev` zone, so it also covers other projects' `/api/` paths, which is probably
  wanted.

If a limit is reached anyway, the pages keep loading (they are static assets); API calls fail with
`429` (Worker requests) or `500` (D1) until 00:00 UTC, and the board says it cannot load calls.

## Limitations

- San Francisco's dataset is published once a day, so its board is never live.
- The Seattle feed does not include unit assignments, so the board cannot show them.
- Calls the agency deletes from its feed are not deleted here; they age out after 30 days.
- The weekly summary is refreshed at most once an hour, so it can trail the live list by up to an
  hour. There are no archived weekly pages yet.
- Rate limits are approximate and counted per Cloudflare location, and many viewers behind one
  address share them.
- Explainers cover the most common call types. Less common Seattle codes, such as numbered
  response levels, are shown with a category but no explainer, because the city does not publish
  definitions for them.
- Feed health is visible on the board, but there is no external alerting.

## Roadmap

- More cities with real-time public feeds, via the adapter interface.
- Archived weekly summary pages and longer-range statistics.
- Open Graph images per board and per explainer (there is one site-wide image today).
- Alerting when a feed has been failing or late for longer than its threshold.
- A read-only MCP server so an assistant can answer "what is Seattle Fire running right now?".

## License

MIT for the code. Call data belongs to the agencies that publish it and is used under the
licenses listed above.
