# Fire/EMS Live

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
- **Static pages** for each board and for 16 call type explainers, with JSON-LD, a sitemap and
  robots.txt.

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
 D1  calls (upsert by content hash)  ·  feed_status (health per board)
                   │ inserted/updated calls + status
                   ▼
 BoardHub Durable Object, one per board ── hibernatable WebSockets ──► browsers
                                                                        ▲
 Astro static pages (Workers Static Assets) + /api/* on the same Worker ┘
```

One Worker serves everything: static Astro output as assets, `/api/*` routes, the cron handler
and the Durable Object class.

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
- **Snapshot over HTTP, changes over WebSocket.** The Durable Object keeps no call state. Browsers
  load the newest calls from the API and use the socket only for what changed, so a hibernated or
  restarted object loses nothing. Keep-alive pings are answered by the runtime without waking the
  object.
- **The weekly summary ends at the newest stored call**, not at "now", so a daily-published feed
  still gets a full week. The board says when less than a week of history is stored.
- **Retention is 30 days.** Older calls are pruned on each cron run.

## Running locally

Requirements: Node 22.23 or later and pnpm 10.

```sh
pnpm install
pnpm dev                # builds the site, applies D1 migrations locally, starts wrangler dev on :8811
```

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

- **Unit tests** cover time zone conversion, block-level privacy, call type classification, feed
  health rules, and the board's client-side merge and formatting logic.
- **Contract tests** run each adapter against a recorded payload from the real feed and check
  that renamed columns, changed timestamp formats and error bodies fail loudly.
- **Integration tests** run the full pipeline against a real local D1 and Durable Object:
  idempotent re-ingest, corrections, contract failures, HTTP failures, the cron scheduler,
  retention, the HTTP API and WebSocket fan-out.
- **End-to-end tests** build the site, start the Worker with a throwaway local database, push the
  recorded fixtures through the real pipeline via an e2e-only route, and check the pages in
  Chromium, including a call arriving on an open board.

Tests never touch the network. Adapters receive `fetch` as a dependency and tests pass a fake that
serves fixtures; any other outbound request from the test runtime gets a 599.

Fixtures are recorded by hand with `pnpm fixtures:record`, which saves recent rows from both feeds
to `test/fixtures/`. Re-record when a feed changes format on purpose, then update the adapter
until the contract tests pass again.

The `/__dev/boards/:id/ingest` route that the e2e tests use only exists when `DEV_ROUTES` is
`"true"`, which is set only in the `e2e` wrangler environment.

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

Not deployed yet. To deploy your own copy:

1. `wrangler d1 create fire-ems-live` and put the returned id in `wrangler.jsonc`.
2. `wrangler d1 migrations apply DB --remote`
3. `SITE_URL=https://your-domain pnpm build:site` so canonical URLs and the sitemap use your
   domain, then `wrangler deploy`.
4. Optionally `wrangler secret put SOCRATA_APP_TOKEN`.

## Limitations

- San Francisco's dataset is published once a day, so its board is never live.
- The Seattle feed does not include unit assignments, so the board cannot show them.
- Calls the agency deletes from its feed are not deleted here; they age out after 30 days.
- The weekly summary is computed on request and cached for five minutes. There are no archived
  weekly pages yet.
- Explainers cover the most common call types. Less common Seattle codes, such as numbered
  response levels, are shown with a category but no explainer, because the city does not publish
  definitions for them.
- Feed health is visible on the board, but there is no external alerting.

## Roadmap

- More cities with real-time public feeds, via the adapter interface.
- Archived weekly summary pages and longer-range statistics.
- Open Graph images per board and per explainer.
- Alerting when a feed has been failing or late for longer than its threshold.
- A read-only MCP server so an assistant can answer "what is Seattle Fire running right now?".

## License

MIT for the code. Call data belongs to the agencies that publish it and is used under the
licenses listed above.
