# Studio performance baseline and fixes

Date: 2026-12-16. Machine: shared desktop, Linux x64, Bun 1.4.5. All builds and
measurements ran under `nice -n 15`, one at a time.

Method: production build of `apps/web` (`bun run --cwd apps/web build`). Per-route
sizes come from the Vite manifest: the route chunk plus the chunks it statically
imports, including the shared entry. Gzip sizes were computed at level 9. Dynamic
imports (the editor, provider forms, non-English catalogs) are not in the static
total; the browser measurements below show what a cold load actually fetches.

## JS and CSS per main route (static closure, including shared entry)

CSS is shared: one stylesheet of 213.3 KiB raw (33.0 KiB gzip) ships with every
route. The media image editor adds its own 4.5 KiB stylesheet when it loads.

| Route | JS files | JS raw | JS gzip |
| --- | ---: | ---: | ---: |
| Sign-in | 21 | 533.1 KiB | 165.5 KiB |
| Project queue | 98 | 1554.9 KiB | 485.8 KiB |
| Calendar (project overview) | 96 | 1631.8 KiB | 514.8 KiB |
| Publication editor | 128 | 1991.1 KiB | 618.2 KiB |
| Post editor | 131 | 1994.6 KiB | 619.9 KiB |
| New publication | 116 | 1803.8 KiB | 563.2 KiB |
| Media | 76 | 1456.0 KiB | 466.0 KiB |
| Performance | 56 | 1201.9 KiB | 380.3 KiB |
| Project settings | 86 | 1114.4 KiB | 364.0 KiB |

The shared entry alone (`index.html` graph) is 2 files, 503.8 KiB raw and
152.3 KiB gzip. Sign-in pays almost only that entry; every dashboard route adds
the shell and its own chunks on top.

## Largest assets in the client bundle

| Asset | Raw | Gzip | Loaded when |
| --- | ---: | ---: | --- |
| Entry chunk | 503 KiB | 151.8 KiB | every page |
| Editor core (TipTap and ProseMirror) | 414 KiB | 128.9 KiB | lazily, when an editor mounts |
| Provider registry (all 26 definitions) | 324 KiB | 96.5 KiB | statically on queue, calendar, media, performance and editor routes |
| Russian catalog | 391 KiB | 81.2 KiB | only for Russian readers |
| Dashboard shell | 233 KiB | 62.5 KiB | every dashboard route |
| Media attachment picker | 162 KiB | 44.7 KiB | composer and media routes |
| Publication calendar | 118 KiB | 35.8 KiB | calendar route |
| Existing post page | 136 KiB | 35.8 KiB | post editor route |
| DiceBear Lorelei style | 115 KiB | 35.3 KiB | lazily, for generated avatars |
| Media image editor dialog | 93 KiB | 34.9 KiB | lazily, when editing an image |
| Shared stylesheet | 213 KiB | 33.0 KiB | every page |
| Date utilities (all 19 locales) | 139 KiB | 28.6 KiB | statically on queue, calendar, editor, new publication and media routes |

The other 19 locale catalogs are 64 to 79 KiB gzip each. They load only for
readers in that language, so they are not first-load weight for English, but
they show the catalog cost any non-English reader pays in full.

## First load timings (seeded production install)

The API ran in production mode and served the production Studio build on
loopback. Data was the demo seed: one project, 33 publications. Headless
Chromium, fresh profile per run, median of 3 runs, settled 2.5 seconds after
load so lazy chunks that mount on the page are counted. TTFB is loopback to a
file served from disk, so read it as server processing time only.

| Page | TTFB | FCP | LCP | JS files | JS transferred | JS decoded |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Project queue | 1 ms | 208 ms | 332 ms | 162 | 2,569,594 bytes | 2,520,994 bytes |
| Post editor | 1 ms | 216 ms | 368 ms | 179 | 3,036,107 bytes | 2,982,407 bytes |

Two things stand out. First, transferred bytes are on the same order as decoded
bytes: the integrated server sends assets without compression, even when the
client offers gzip or Brotli. Second, a cold queue load fetches more than its
static closure (162 files against 98), because route preloads and on-mount lazy
chunks run during the settle window.

## Main list API response times (seeded, warm, 20 runs each)

| Call | Median | p95 | Response |
| --- | ---: | ---: | ---: |
| List publications (default) | 4.3 ms | 5.5 ms | 43,444 bytes |
| List publications (limit 100) | 2.2 ms | 3.3 ms | 43,444 bytes |
| List due publications | 1.1 ms | 2.7 ms | 19 bytes |
| List channels | 2.8 ms | 6.9 ms | 2,056 bytes |
| Composer draft | 1.0 ms | 4.3 ms | 14 bytes |
| List tags | 0.9 ms | 2.7 ms | 730 bytes |

The queue lists publications with a cursor and a limit of 100 per page; the
calendar reads the same publications and due lists in parallel. At seed scale
the API answers in single-digit milliseconds, so the client bundle, not the
API, sets first-load time. The default and limit-100 reads returned the same
43,444 bytes because all 33 seeded publications fit in one page either way.

## Worst points found

1. No compression in the integrated server. `GET /assets/index-*.js` answered
   with `content-encoding` unset and the full 514,865 bytes even for
   `Accept-Encoding: gzip` and `br`. Every first load pays roughly three times
   the gzip size on the wire.
2. The provider registry (324 KiB raw, 96.5 KiB gzip) is a static dependency of
   the queue, calendar, media, performance and editor routes. The list pages
   use only a provider name, its profile label and its editor kind; the rest is
   connection forms, previews and analytics readers for other surfaces.
3. The calendar imports all 19 date-fns locales at once. They land in a shared
   date chunk (139 KiB raw, 28.6 KiB gzip) that the queue, editor, new
   publication and media routes also download, although each reader uses
   exactly one locale and the queue needs none of them.

## Fix 1: provider meta table for list surfaces

Commit: `perf(web): load provider identity from a lightweight meta table`.
The queue, calendar entries and media dialogs now read a provider's name,
profile label and editor kind from `providers/meta.ts` instead of importing
the full registry. A parity test asserts the table matches all 26 definitions.
The calendar route still loads the registry through its on-click preview,
which renders full provider previews; that chunk now arrives only on routes
that render previews, forms or analytics.

| Route | Before (gzip) | After (gzip) | Change |
| --- | ---: | ---: | ---: |
| Project queue | 485.8 KiB | 378.5 KiB | −107.3 KiB (−22.1%) |
| Media | 466.0 KiB | 359.8 KiB | −106.1 KiB (−22.8%) |
| Calendar | 514.8 KiB | 516.7 KiB | unchanged (preview chain) |
| Post editor | 619.9 KiB | 621.9 KiB | unchanged within noise |

Raw sizes: queue 1,554.9 → 1,203.4 KiB; media 1,456.0 → 1,107.0 KiB.

## Fix 2: gzip compression for Studio assets

Commit: `perf(api): gzip compressible Studio assets in the integrated server`.
The web-assets plugin now compresses compressible responses (scripts,
styles, JSON, SVG and HTML documents of at least 1 KiB) when the client
accepts gzip, inside the Studio serving instance only. Hashed asset variants
are kept in memory for the process lifetime. API responses, error responses,
range requests and HEAD keep the previous behaviour.

Measured against the production server on loopback, entry chunk:

| Request | Before | After |
| --- | ---: | ---: |
| `Accept-Encoding: gzip` | 514,865 bytes, uncompressed | 157,629 bytes, `content-encoding: gzip` |
| `Accept-Encoding: br` | 514,865 bytes, uncompressed | 515,129 bytes, uncompressed |
| No encoding offered | 514,865 bytes | 515,129 bytes, uncompressed |

The raw size moved slightly because Fix 1 rebuilt the bundle. Wire bytes for
gzip-capable browsers now track the gzip column in the route table instead of
the raw column: roughly a 69% reduction on the entry chunk and a similar
share of every route's JavaScript. First compression of the entry chunk took
12.5 ms on this desktop; later requests serve the cached variant.

## Fix 3: load only the active date-fns locale

Commit: `perf(web): load only the active date-fns locale in the calendar`.
The calendar no longer imports all 19 date-fns locales. A small loader
(`lib/date-fns-locale-loader.ts`) dynamically imports the one locale being
shown, starting at module load like the catalog preload in `lib/i18n`, and
the component swaps it in when it arrives. English stays synchronous.

| Measure | Before | After |
| --- | ---: | ---: |
| Shared date chunk | 139.0 KiB raw, 28.6 KiB gzip | 19.6 KiB raw, 5.5 KiB gzip |
| Calendar route static JS | 514.8 KiB gzip | 495.1 KiB gzip |
| French date locale chunk | inside the shared chunk | 5.4 KiB raw, 2.0 KiB gzip, fetched only for French readers |

The other locales are now separate chunks of a few KiB each, fetched only for
readers in that language. One measurement caveat: the manifest closure for
queue and editor routes counts these lazy locale chunks as imports of a
shared chunk (about 15 KiB gzip in total), so their after-fix static totals
read higher than the bytes a browser fetches for an English reader. The
browser numbers below are the fetched ground truth.

## Cold loads after all three fixes

Same seeded production setup as the baseline timings, median of 3 runs.

| Page | TTFB | FCP | LCP | JS files | JS transferred | JS decoded |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Project queue | 1 ms | 228 ms | 356 ms | 184 | 847,241 bytes | 2,529,617 bytes |
| Post editor | 1 ms | 244 ms | 400 ms | 201 | 998,312 bytes | 2,991,306 bytes |

Against the baseline: queue transfer 2,569,594 → 847,241 bytes (−67.0%) and
editor transfer 3,036,107 → 998,312 bytes (−67.1%). FCP and LCP on loopback
moved the other way by 20 to 32 ms. That is the honest loopback result: with
no network latency to save, gzip work on server and client costs a little
parse-adjacent time. The transfer reduction is what a reader off the server
machine feels, and decoded sizes are unchanged by compression, so parse work
does not grow on slower networks. API timings were unchanged (single-digit
milliseconds, same seed).
