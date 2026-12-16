# Server and database performance, round 2

Date: 2026-12-16. Machine: shared desktop, Linux x64, 31 GB RAM, Bun 1.4.5.
All measurements ran under `nice -n 15`, one heavy command at a time. Round 1
(client bundles and compression, #455) is in
[studio-performance-2026-12-16.md](studio-performance-2026-12-16.md). This
round covers the server and database side: no features added, no behaviour
changed; response shapes and row counts are identical before and after
(checked per case below).

## Method and topology

Seed: `scripts/perf-seed.ts`, deterministic (seeded PRNG, UUID-shaped ids so
id order does not correlate with creation order the way sequential ids would).
One workspace, one project, one signed-in user, 8 channels, 50 tags, 5,000
posts fanned out to 15,000 publications (3 channels per post) over the year
ending at the anchor `PERF_NOW` (2026-12-16 12:00 UTC), 2,000 media assets,
6,465 inbox comments (about 30% answered), 35,798 audit facts, one working
draft per publication and a target revision for every non-draft,
non-cancelled publication. Publication states mix published, cancelled,
draft, scheduled, ready, failed, ambiguous and publishing with age-dependent
weights; scheduled work clusters around "now", some of it future-dated, and
about 1% of posts sit in the trash. The same script seeds either engine
(`--sqlite <path>` / `--postgres-url <url>`).

Engines: SQLite through the production profile (WAL, 64 MiB cache, file
backed, 52 MB on disk), and PostgreSQL 18.7 in a disposable local container
(tuned like the CI test server: fsync off, `shared_buffers=64MB`,
autovacuum off). `ANALYZE` ran after seeding on PostgreSQL for the headline
before/after pair, because a maintained installation carries planner
statistics; the no-statistics behaviour is recorded separately below as a
robustness finding.

Before-state code is `2b6463ad2` (origin/main where this branch forked),
measured on seeded data without migration 0065 and without the store fixes;
after-state code is this PR. Each side was reseeded with the same
`perf-seed.ts` at its own code state, so data, seed and hardware match and
only the code and schema differ.

Calls measured (`scripts/perf-measure.ts`) are the store calls behind the
API reads Studio makes: publication summary pages for every queue tab
(all/scheduled/draft/published/cancelled) and every sort, first and second
pages, channel and tag filtered pages, calendar month and week traversals
(all pages, as the calendar loads them), publication editor state, inbox
pages (all/unreplied/search), project analytics for 30 days and 365 days,
media library pages (newest/name/largest/search), the tag list with post
counts, global search, and the all-projects overview summaries. Two warmup
runs per case are discarded; every measured run is listed in the appendix.

Protocol per dataset:

| Dataset                             | Runs per case | Notes                                                                                                                                                                                                                   |
| ----------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite before / after               | 20 / 20       | Paired back-to-back on identical seeded data (schema without/with migration 0065), load average 3–5                                                                                                                     |
| PostgreSQL before (with statistics) | 3             | Several cases take multiple seconds per call before the fix; 20 runs would have burned ~15 minutes on the tag-filtered cases alone. Tag-filtered cases were timed separately with 3 runs after the main run was stopped |
| PostgreSQL after                    | 20            | Back-to-back after reseeding with migration 0065                                                                                                                                                                        |
| PostgreSQL before (no statistics)   | 20            | Robustness finding only; analytics cases excluded because they did not finish (see below)                                                                                                                               |

EXPLAIN evidence comes from `scripts/perf-explain.ts`, which wraps the
database handle in a recorder that captures the exact prepared statements
(text and parameters) the stores execute for the slowest calls, then
EXPLAINs each distinct statement with those parameters on the same
database: `EXPLAIN (ANALYZE, BUFFERS)` on PostgreSQL, `EXPLAIN QUERY PLAN`
on SQLite. After-state plans were rerun this way for this record; the
before-state SQLite plans were rerun the same way in a worktree at
`2b6463ad2` against the before-state seeded database, so both sides quote
the stores' real statements. Headline after-state evidence: PostgreSQL
`created_asc` phase one is an `Index Scan Backward using
publications_project_created_idx` (106 rows in 0.082 ms actual) instead of a
project sort, the queue phase-one `Limit` node completes 101 rows in
0.485–1.059 ms with `matching_publications` never executed when no tags are
selected, and the created_asc statement executes in 1.2 ms end to end.
SQLite after-state plans show `SEARCH publications USING INDEX
publications_project_created_idx`, `SEARCH publications USING COVERING
INDEX publications_project_counts_idx` for the tab counts, and
`publication_tags_project_tag_pub_idx` as a covering index for the tag
list, where the before-state plans show `SEARCH publications USING INDEX
publications_project_id_id_uidx` plus `USE TEMP B-TREE FOR ORDER BY` and a
`CORRELATED SCALAR SUBQUERY` per row. Timings are store-level; HTTP and
serialization overhead on loopback is a few milliseconds and does not
change any conclusion. Response bytes below are the JSON encoding of the
store result.

## Worst points found

1. **The queue page statement did everything per row**: for every one of the
   project's 15,000 publications it joined posts, both channel views and the
   working draft, aggregated the publication's tags through a correlated
   subquery that scans the project's tag index per row, and only then sorted
   and limited. SQLite: `SEARCH publications USING INDEX
   publications_project_id_id_uidx` + `USE TEMP B-TREE FOR ORDER BY` with a
   `CORRELATED SCALAR SUBQUERY` per row. Every page request also ran the
   summary counts over all visible publications with eight
   `count(distinct post_id)` aggregates (five temp B-trees on SQLite).
2. **PostgreSQL re-evaluated the tag-matching CTE per row** on some orderings
   even with statistics: `queue.sort.created_asc`, `scheduled_asc` and
   `scheduled_desc` took ~14 s per call (median of 3), calendar month
   traversal 5.2 s, channel-filtered page 1.7 s. The plan inlines
   `matching_publications` into a per-row EXISTS probe.
3. **Analytics history never finished on PostgreSQL without statistics**:
   the purged-publication join was probed once per fact row (36k × scan of
   the project's publication facts). One call was still running after
   3m13s when terminated and exceeded a 30 s statement timeout under
   EXPLAIN ANALYZE. With statistics it takes ~0.26 s.
4. **No created-date index**: created-date queue sorts sorted the whole
   project on both engines.
5. **Tag list post counts** walked `publication_tags` by its primary key
   (project, publication, tag) and joined publications and posts for every
   assignment: 74 ms median on SQLite for 50 tags.
6. **Counts joined the channel context view per publication** although the
   foreign keys (publication → attachment → channel) already guarantee the
   match; the join was pure overhead in the counts CTE.

Without planner statistics PostgreSQL additionally collapsed across the
board (20-run medians): tag list 4,169 ms, media library ~1,800 ms per page,
published tab 2,620 ms, inbox ~140 ms. Those plans are statistics-driven and
a maintained installation analyzes its tables; they are recorded here
because the same queries are one stale-stats moment away from them. The
fixes below make the worst of these shapes plan-independent (materialized
sets computed once), but dump-and-restore without analyze remains a known
trap worth an operator note; automatic `ANALYZE` after migrations and
after restore is handled in the follow-up change.

## Fixes

All in `packages/db`, behaviour-preserving, both engines:

- **Two-phase queue page reads** (`manual-store/publication-read-store.ts`):
  phase one selects only publication ids under the existing filters, cursor
  predicates and ordering (same visibility joins: post not trashed, channel
  present, channel profile present, working draft exists); phase two loads
  the detail rows (including the per-row tag aggregate) for those ids alone,
  driven by an `IN` subquery over the id list. The scan/sort phase no longer
  pays for detail joins or the tag aggregate per project row. Cursor
  encoding still derives from the same detail rows, so cursors are
  byte-identical. An early variant used EXISTS over `json_each` for phase
  two; SQLite scanned all 15,000 publications probing it (112 ms median) —
  the IN form drives from the 101 ids (0.4 ms).
- **`matching_publications` is materialized** in the page and counts
  statements, so PostgreSQL computes the tag-matching set once instead of
  re-evaluating it inside a per-row EXISTS probe. With no tags selected
  the materialized set is never scanned on PostgreSQL (EXPLAIN: "CTE
  matching_publications Scan never executed"), and SQLite timing was
  unchanged (30.0 vs 30.8 ms for the counts statement).
- **Counts drop the channel context join** (foreign-key redundant, see
  finding 6) and read through a covering index.
- **Analytics purged-facts join is a materialized CTE** in
  `analytics-store.ts`, computed once per history read instead of probed
  per fact row.
- **Migration 0065** (`0065_queue_and_counts_indexes.sql`):
  `publications(project_id, created_at DESC, id)` for the created-date
  sorts; `publications(project_id, state, delivery_mode, review_state,
  post_id, scheduled_at, id)` covering the counts and overview aggregates
  (its `(state, delivery_mode, review_state)` prefix is also the
  due-manual-publication eligibility filter; it does not serve calendar
  ranges, whose `scheduled_at` filter sits behind those columns);
  `publication_tags(project_id, tag_id, publication_id)` for the tag filter
  and tag list; `audit_events(project_id, entity_type, created_at,
  sequence)` for the analytics history filter and order. The older
  `publication_tags(project_id, tag_id)` index is dropped in the same
  migration: the new three-column index shares its left prefix, so keeping
  both would only tax writes. A queue-order index `(project_id, scheduled
  bucket, scheduled_at, updated_at DESC, id)` was tried and dropped: both
  planners then scanned in schedule order and applied the calendar range
  late (SQLite calendar first page 22 ms → 144 ms median), which is slower
  than filtering first and sorting the survivors.
- **Non-transactional migration maintenance** (`sql/migrator.ts`): new
  `-- postdot:postgres-maintenance` / `-- postdot:sqlite-maintenance`
  sections run outside the migration transaction, before it, and the
  migration is recorded only after they succeed. Migration 0065 builds its
  PostgreSQL indexes there with `CREATE INDEX CONCURRENTLY IF NOT EXISTS`
  so writes are not blocked during a rolling release; an invalid index
  left by an interrupted build is detected, dropped concurrently, and
  rebuilt. No lock is held across maintenance statements (a reserved
  connection would starve single-connection pools such as the transfer
  quiescence handle): two racing builders converge by retrying the lost
  race (deadlock/duplicate-table) and verifying every named index is valid
  before the migration records. Transactional migrations carry no
  `lock_timeout` (they log the blocking session instead); maintenance
  builds keep a 30 s bound per lock phase. The history-table lock is taken
  with `LOCK TABLE` before any read, so a racing migrator's snapshot cannot
  hide a just-recorded migration. Runner tests cover the maintenance path,
  the invalid-index recovery, definition mismatches, and two racing
  migrators on PostgreSQL.
- **`schema-introspection.ts`** keeps index direction on both engines:
  SQLite reads the `desc` flag from `pragma_index_xinfo` and PostgreSQL
  keeps the `DESC` in `pg_get_indexdef`, both normalized to `<name>` or
  `<name> DESC`, so a direction drift between engines fails the parity
  test instead of being stripped into invisibility.
- **Parity tests**: the portable schema parity test enumerates applied
  migrations; it now includes 0065 and passes on both engines (SQLite-only
  and PostgreSQL↔SQLite full comparison). Store suites (manual store,
  analytics store, migrations, schema parity, inbox and CSV export routes)
  pass on both engines.

## Results

Medians in milliseconds; p95 and every individual run are in the appendix.
`rows` is the result row count, identical before and after in every case.

### SQLite (20 runs each, paired)

| Case                      | Before median | After median |    Δ |
| ------------------------- | ------------: | -----------: | ---: |
| queue.all.first-page      |         117.4 |         80.6 | −31% |
| queue.all.second-page     |         225.4 |        164.4 | −27% |
| queue.tab.scheduled       |          71.5 |         55.6 | −22% |
| queue.tab.draft           |          68.0 |         55.8 | −18% |
| queue.tab.published       |         101.4 |         72.5 | −28% |
| queue.tab.cancelled       |          70.7 |         56.8 | −20% |
| queue.sort.updated_desc   |         118.3 |         88.1 | −26% |
| queue.sort.updated_asc    |         120.1 |         90.3 | −25% |
| queue.sort.created_desc   |         112.1 |         48.2 | −57% |
| queue.sort.created_asc    |         117.0 |         49.5 | −58% |
| queue.sort.scheduled_desc |         121.8 |         89.6 | −26% |
| queue.sort.scheduled_asc  |         122.9 |         91.1 | −26% |
| queue.channel             |          31.4 |         20.2 | −36% |
| queue.tags                |          12.4 |          9.4 | −24% |
| queue.tags.single         |          18.8 |         12.8 | −32% |
| calendar.month.first-page |          22.1 |         13.8 | −37% |
| calendar.month.all-pages  |         108.4 |         69.7 | −36% |
| calendar.week.all-pages   |          40.5 |         30.5 | −25% |
| publication.editor-state  |          0.34 |         0.34 |    — |
| inbox.all                 |          16.8 |         15.7 |  −7% |
| inbox.unreplied           |          17.6 |         13.6 | −23% |
| inbox.search              |           8.2 |          8.1 |    — |
| performance.30d           |          72.1 |         68.4 |  −5% |
| performance.365d          |         333.5 |        250.4 | −25% |
| media.library.newest      |           2.8 |          2.7 |    — |
| media.library.name_asc    |           2.2 |          2.2 |    — |
| media.library.largest     |           2.3 |          2.2 |    — |
| media.library.search      |           1.0 |          1.0 |    — |
| tags.list                 |          73.8 |         23.9 | −68% |
| search.body               |           5.2 |          5.0 |    — |
| search.title              |           5.5 |          4.7 | −15% |
| overview.summaries        |          25.1 |         20.3 | −19% |

### PostgreSQL, with statistics (before: 3 runs, after: 20 runs)

| Case                       | Before median | After median |    Δ |
| -------------------------- | ------------: | -----------: | ---: |
| queue.all.first-page       |         205.3 |         95.5 | −53% |
| queue.all.second-page      |         341.8 |        192.9 | −44% |
| queue.tab.scheduled        |          77.1 |        104.0 | +35% |
| queue.tab.draft            |          79.7 |        104.0 | +30% |
| queue.tab.published        |         140.3 |        126.9 | −10% |
| queue.tab.cancelled        |          76.4 |        102.6 | +34% |
| queue.sort.updated_desc    |         172.1 |        141.2 | −18% |
| queue.sort.updated_asc     |         183.2 |        140.3 | −23% |
| queue.sort.created_desc    |         177.9 |         97.5 | −45% |
| queue.sort.created_asc     |      13,996.5 |         98.9 | −99% |
| queue.sort.scheduled_desc  |      14,751.8 |        142.8 | −99% |
| queue.sort.scheduled_asc   |      13,773.5 |        143.7 | −99% |
| queue.channel              |       1,746.2 |         38.5 | −98% |
| queue.tags (3 runs)        |          71.1 |         17.3 | −76% |
| queue.tags.single (3 runs) |          78.0 |         24.5 | −69% |
| calendar.month.first-page  |         870.5 |         20.3 | −98% |
| calendar.month.all-pages   |       5,207.9 |        120.8 | −98% |
| calendar.week.all-pages    |         844.0 |         51.6 | −94% |
| publication.editor-state   |           4.5 |          2.8 | −37% |
| inbox.all                  |          31.1 |         28.3 |  −9% |
| inbox.unreplied            |          28.6 |         39.3 | +37% |
| inbox.search               |          22.2 |         19.2 | −14% |
| performance.30d            |          75.4 |         68.2 | −10% |
| performance.365d           |         256.7 |        250.9 |  −2% |
| media.library.newest       |           6.1 |          4.6 | −24% |
| media.library.name_asc     |           6.4 |          5.2 | −18% |
| media.library.largest      |           4.8 |          7.8 | +64% |
| media.library.search       |           3.7 |          3.2 | −16% |
| tags.list                  |          40.7 |         39.2 |  −4% |
| search.body                |          18.6 |         18.1 |    — |
| search.title               |          16.8 |         16.0 |    — |
| overview.summaries         |          11.7 |          9.5 | −19% |

Run counts are unequal on PostgreSQL (3 before runs versus 20 after; see
the protocol table), so small deltas are **unresolved**: the
scheduled/draft/cancelled tab differences (+27–33 ms), `inbox.unreplied`
(+37%), `media.library.largest` (+64% on a 4.8→7.8 ms base), and every
sub-200 ms case within roughly ±40% cannot be separated from load noise at
three before-runs. A plausible cause for the tab cases is the extra
phase-two round trip plus materialized-CTE planning on paths that were
already fast, but confirming it needs an equal-count rerun. The −94% and
deeper collapses are orders of magnitude outside that noise. The 365-day analytics
response is 2.6 MB of JSON either way (338 day buckets plus current
snapshot); Studio's performance page defaults to 30 days, and shrinking the
365-day payload would change the API contract, so it stays.

## Studio interaction at 1,000 visible queue rows

Measured with `scripts/perf-interaction.ts` against a production-mode API +
Studio build serving the seeded SQLite database (after-state), Chromium
headless, Playwright tracing on. The queue was switched to the per-channel
view and the "Load more" button clicked until 1,074 publication rows were
rendered (11 pages). Interaction time is click → second painted frame.
A first run at 51 rows (default per-post view, one page) gave 294–657 ms
for the same gestures, so most of the cost below grows with loaded rows.

| Gesture (1,074 rows loaded) | Click → paint |
| --------------------------- | ------------: |
| Tab: Scheduled              |    1,120.8 ms |
| Tab: Drafts                 |      534.7 ms |
| Tab: Published              |      404.1 ms |
| Tab: All                    |    3,651.0 ms |
| Select first row checkbox   |    1,760.4 ms |
| Type in queue search        |    1,797.4 ms |

Long tasks over the whole session: 53 (35 over 100 ms, max 2,673 ms), most
of them during the eleven page loads themselves. The trace is not committed
(46 MB); regenerate with the script above.

Diagnosis: the server answers each page in ~14–95 ms in this state, so the
stall is client-side rendering. `QueueAgenda` renders every loaded row (no
virtualization; sections carry `content-visibility: auto`, which defers
layout/paint but not React rendering), and although `AgendaRow` is wrapped
in `memo`, the page passes a fresh `actions` object and fresh callback
identities (`changeRowSelection` and friends are re-created per render), so
memo never hits and a checkbox toggle re-renders all ~1,000 rows. Fixing
that means stabilizing those callback/object identities in
`publication-queue-page.tsx` (careful audit for stale closures), then
re-measuring; if it is still slow, virtualize the agenda. That is client
work outside this round's server/database scope, so it is recorded here as
the measured residual rather than half-fixed.

## Notes and limits

- The machine is shared; load average ranged 2–14 during the session.
  SQLite before/after pairs ran back-to-back minutes apart. PostgreSQL
  before ran at load ~2–3, after at ~1–3. Absolute numbers move with load;
  the multi-second PostgreSQL collapses and the consistent SQLite deltas do
  not.
- Store-level timings exclude HTTP, auth middleware and JSON serialization
  (~1–5 ms on loopback for a 100-row page). Editor-state and overview calls
  include their access checks.
- `listPublicationSummaries` (the unbounded all-pages store loop) has no
  Studio caller; it remains as a store API with identical semantics. The
  due-publications read is unbounded by design (it returns every overdue
  manual publication; the count is data-dependent, not page-dependent).
- Search scans post title/body with `instr`/`strpos` over the project's
  posts (5.0 ms at 5,000 posts on SQLite, 18 ms on PostgreSQL). A trigram
  or FTS index would be the next step if projects grow past ~50k posts;
  at this scale it is not the bottleneck.
- Inbox counts aggregate over all of the project's comments per page read
  (6,465 comments here: 13–17 ms SQLite, 19–39 ms PostgreSQL). The replies
  EXISTS probe uses `publication_comment_replies_project_publication_parent_idx`
  on both engines.

## Appendix: every measured run

Timings in milliseconds, in run order, two warmups discarded per case.
Every measured run is tabulated here; the raw per-run JSON files are not
committed, so this appendix is the record. SQLite before/after: 20 runs
each, before-state code `2b6463ad2`. PostgreSQL before (statistics): 3
runs (tag cases are separate 3-run timings quoted in the table above);
PostgreSQL after: 20 runs. PostgreSQL no-statistics before: 20 runs,
analytics excluded there because the calls did not finish.

### SQLite before (20 runs)

| Case                      | Runs (ms)                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| queue.all.first-page      | 112.84, 110.62, 109.8, 115.46, 128.05, 126.76, 120.35, 121.47, 120, 120.44, 117.42, 117.47, 117.55, 116.91, 116.32, 112.31, 123.88, 113.04, 112.28, 112.43    |
| queue.all.second-page     | 231.62, 227.42, 225.95, 226.56, 224.1, 227.23, 228.89, 269.9, 301.98, 218.49, 219.19, 220.93, 225.83, 222.19, 223.33, 225.43, 221.06, 223.65, 219.59, 221.72  |
| queue.tab.scheduled       | 70.43, 70.58, 72.09, 71.45, 71.6, 71.44, 69.82, 70.52, 73.66, 70.16, 73.43, 72.33, 74.48, 77.38, 72.62, 71.45, 71.52, 71.46, 70.71, 71.93                     |
| queue.tab.draft           | 67.64, 67.33, 66.92, 66.64, 68.16, 67.3, 67.61, 67.43, 68.48, 69.09, 69.25, 68.5, 70.48, 72.81, 69.39, 68, 67.59, 66.81, 67.98, 68.36                         |
| queue.tab.published       | 105.61, 104.17, 100.54, 101.36, 101.09, 102.71, 99.61, 99.9, 100.28, 100.39, 100.93, 103.1, 101.43, 100.7, 100.43, 102.33, 103.62, 101.33, 101.71, 103.47     |
| queue.tab.cancelled       | 68.55, 83.67, 140.46, 127.18, 71.89, 71.19, 68.36, 70.38, 68.59, 69.04, 68.61, 71.35, 70.9, 69.31, 69.04, 72.46, 70.52, 70.37, 75.92, 70.69                   |
| queue.sort.updated_desc   | 137.56, 126.52, 120.27, 119.26, 119.6, 121.1, 117.22, 117.77, 118.28, 117, 116.77, 115.69, 117.63, 117.14, 119.38, 117.86, 118.19, 118.74, 118.17, 124.75     |
| queue.sort.updated_asc    | 123.24, 118.63, 118.85, 129.49, 117.73, 119.77, 119.65, 120.05, 123.52, 119.24, 118.88, 122.57, 130.8, 116.46, 116.68, 123.17, 121.02, 118.98, 128.33, 120.61 |
| queue.sort.created_desc   | 110.98, 111.17, 110.28, 113.13, 110.63, 111.11, 111, 111.97, 112.97, 111.42, 110.8, 112.1, 122.3, 115.5, 117.5, 113.33, 115.48, 115.52, 111.97, 117.04        |
| queue.sort.created_asc    | 178.06, 163.17, 120.13, 114.06, 118.33, 116.34, 118.03, 117.07, 120.05, 112.7, 112.7, 113.74, 116.57, 120.47, 118.99, 116.6, 116.98, 110.5, 111.37, 111.04    |
| queue.sort.scheduled_desc | 119.02, 122.15, 120.39, 119.41, 124.1, 122.02, 119.36, 119.87, 122.2, 122.92, 124.01, 120.02, 127.39, 122.6, 122.41, 119.61, 120.47, 118.92, 121.79, 119.19   |
| queue.sort.scheduled_asc  | 124.28, 121.87, 122.04, 126.52, 127.03, 124.58, 125.49, 121.24, 121.42, 122.92, 122.23, 122.39, 124.4, 121.89, 120.23, 120.56, 120.8, 124.84, 123.38, 122.86  |
| queue.channel             | 31.07, 30.78, 30.36, 29.62, 30.93, 31.08, 31.69, 30.97, 30.83, 31.5, 31.77, 35.07, 34.07, 32.85, 31.44, 30.25, 33.76, 34.46, 34.34, 31.2                      |
| queue.tags                | 12.41, 13.18, 12.87, 12.52, 12.25, 12.37, 13.25, 13.29, 13.13, 12.47, 13.51, 12.89, 12.18, 11.95, 11.9, 11.67, 11.86, 11.92, 12.08, 11.87                     |
| queue.tags.single         | 18.58, 18.19, 19.22, 18.54, 19, 18.95, 18.21, 18.03, 17.77, 17.68, 17.36, 17.45, 17.97, 20.08, 18.8, 19.29, 21.92, 39.86, 43.58, 40.6                         |
| calendar.month.first-page | 19.83, 46.81, 22.67, 19.59, 20.57, 20.58, 26.79, 40.66, 27.73, 19.37, 19.4, 19.69, 20.89, 22.97, 23.05, 22.38, 22.07, 22.77, 19.54, 19.27                     |
| calendar.month.all-pages  | 149.31, 137.68, 111.32, 108.75, 101.62, 108.94, 108.4, 110.26, 117.95, 177.12, 106.45, 104.02, 102.67, 105.15, 100.91, 105.37, 105.19, 125.89, 107.93, 102.3  |
| calendar.week.all-pages   | 40.1, 40.73, 40.87, 40.8, 40.53, 40.5, 40.35, 40.67, 40.06, 39.75, 68.94, 87.04, 85.13, 53.69, 41.13, 38.51, 37.7, 37.32, 37.45, 39.95                        |
| publication.editor-state  | 0.39, 0.36, 0.34, 0.37, 0.33, 0.33, 0.34, 0.31, 0.3, 0.37, 0.36, 0.35, 0.31, 0.31, 0.35, 0.35, 0.33, 0.34, 0.31, 0.31                                         |
| inbox.all                 | 16.42, 16.48, 16.63, 17.17, 17.95, 17.02, 16.85, 16.7, 16.77, 16.54, 17.13, 16.86, 17.12, 17.03, 16.76, 15.95, 15.49, 15.72, 15.68, 16.86                     |
| inbox.unreplied           | 15.86, 15.32, 15.33, 15.57, 15.21, 15.59, 16.27, 20.65, 19.07, 17.61, 17.42, 17.54, 17.57, 19.87, 18.73, 18.41, 19.68, 22.45, 20.32, 19.11                    |
| inbox.search              | 11.4, 12.01, 10.92, 10.05, 9.47, 8.8, 8.01, 8.05, 8.08, 7.96, 8.07, 8.12, 8.04, 8.21, 9.1, 8.97, 8.48, 8.17, 7.85, 7.79                                       |
| performance.30d           | 70.54, 67.93, 72.43, 69.51, 70.85, 72.13, 70.44, 68.68, 65.84, 65.56, 80.83, 78.82, 83.18, 77.84, 77.47, 77.13, 70.85, 72.62, 72.43, 67.84                    |
| performance.365d          | 469.62, 362.04, 370.41, 314.06, 353.25, 418.67, 318.61, 331.15, 316.88, 318.68, 540.3, 333.49, 303.93, 308.08, 330.4, 339.29, 345.16, 330.78, 338.98, 308.49  |
| media.library.newest      | 2.88, 3.67, 2.87, 2.8, 2.77, 2.92, 3.54, 2.83, 2.74, 2.79, 2.71, 2.73, 3.66, 2.8, 2.81, 2.85, 2.78, 2.73, 3.64, 2.75                                          |
| media.library.name_asc    | 2.11, 2.13, 2.17, 2.14, 2.15, 2.19, 2.17, 2.22, 2.22, 2.29, 2.24, 2.22, 2.12, 2.21, 2.21, 2.28, 2.22, 2.2, 3.03, 2.19                                         |
| media.library.largest     | 2.2, 2.22, 3.02, 2.21, 2.28, 2.19, 2.31, 2.21, 2.21, 2.88, 2.39, 2.25, 2.18, 2.29, 2.2, 2.28, 2.37, 2.88, 2.16, 2.24                                          |
| media.library.search      | 1, 1.03, 1.01, 1.06, 1.01, 1.14, 1.55, 1.18, 1.04, 1.02, 1.02, 1.01, 0.98, 1.08, 1.06, 1.02, 1, 1.04, 0.98, 1                                                 |
| tags.list                 | 69.92, 69.43, 68.55, 88.25, 77.1, 73.79, 75.3, 105.86, 204.93, 106.06, 83.16, 75.69, 69.2, 69.7, 70.54, 71.65, 73.64, 74.25, 73.17, 72.84                     |
| search.body               | 5.31, 5.22, 5.18, 5.14, 5.25, 5.24, 5.16, 5.06, 5.05, 5.35, 5.29, 5.26, 5.15, 5.15, 5.05, 5.21, 5.53, 5.57, 5.6, 5.68                                         |
| search.title              | 6.38, 5.36, 5.59, 5.34, 5.28, 5.33, 5.52, 5.33, 5.76, 5.62, 5.31, 5.16, 5.27, 5.19, 5.86, 5.82, 5.53, 5.5, 7.59, 6.52                                         |
| overview.summaries        | 25.48, 27.03, 27.49, 24.62, 25.52, 24.53, 24.77, 24.34, 24.38, 24.13, 25.68, 24.51, 25.21, 25.01, 24.92, 28.7, 27.88, 25.76, 25.12, 24.26                     |

### SQLite after (20 runs)

| Case                      | Runs (ms)                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| queue.all.first-page      | 81.51, 79.41, 80.47, 83.7, 84.22, 80.58, 80.1, 81.89, 81.65, 79.8, 80.8, 83.44, 79.41, 79.42, 84.19, 82.63, 79.66, 77.52, 77.15, 78.97                        |
| queue.all.second-page     | 164.41, 160.23, 168.75, 162.42, 163.61, 165.08, 162.83, 158.93, 166.28, 161.65, 159.6, 169.57, 167.48, 167.72, 160.09, 162.59, 164.53, 167.82, 164.74, 161.99 |
| queue.tab.scheduled       | 55.47, 55.63, 57.07, 56.84, 60.04, 55.89, 55.65, 53.75, 54.18, 54, 54.97, 55.61, 55.77, 56, 56.32, 54.2, 53.88, 53.78, 53.7, 53.52                            |
| queue.tab.draft           | 55.25, 54.97, 54.46, 56.4, 54.96, 56.67, 55.8, 54.79, 56.87, 58.37, 57.48, 55.57, 55.06, 58.64, 56.44, 55.93, 56.48, 55.02, 55.14, 54.53                      |
| queue.tab.published       | 71.56, 71.66, 72.07, 75.18, 73.96, 72.19, 72.49, 72.43, 71.13, 71.42, 72.33, 74.44, 73.89, 73.22, 72.18, 71.13, 73.12, 82.48, 80.41, 82.39                    |
| queue.tab.cancelled       | 61.44, 59.63, 58.28, 59.28, 63.04, 59.25, 56.79, 55.45, 55.19, 55.65, 56.45, 56.24, 57.07, 55.64, 56.9, 59.32, 56.48, 55.37, 56.48, 55.31                     |
| queue.sort.updated_desc   | 85.81, 86.58, 86.71, 81.9, 85.02, 81.98, 85.15, 85.09, 86.63, 88.93, 93.44, 93.13, 92.11, 87.45, 89.63, 88.3, 88.33, 92.82, 93.71, 88.07                      |
| queue.sort.updated_asc    | 88.25, 89.72, 89.44, 89.65, 90.41, 89.23, 94.18, 102.3, 87.69, 89.52, 90.84, 91.3, 93.27, 95.7, 90.28, 88.27, 93.83, 95.67, 88.5, 87.37                       |
| queue.sort.created_desc   | 48.44, 47.7, 48.93, 49.11, 47.55, 47.26, 47.73, 47.42, 48.86, 48.1, 49.06, 48.33, 48.24, 47.92, 48.29, 47.74, 47.92, 47.93, 48.52, 48.76                      |
| queue.sort.created_asc    | 48.44, 48.66, 48.24, 47.65, 47.82, 47.08, 47.37, 47.42, 48.28, 48.87, 51.04, 51.36, 50.56, 49.45, 50.76, 50.75, 51.67, 50.93, 52.8, 49.55                     |
| queue.sort.scheduled_desc | 92.87, 91.27, 92.89, 89.39, 91.01, 87.82, 89.56, 88.32, 89.26, 88.94, 87.02, 85.42, 87.24, 85.98, 88.14, 93.51, 97.37, 98.27, 94.02, 96.24                    |
| queue.sort.scheduled_asc  | 90.2, 89.16, 92.03, 89.09, 91.1, 91.21, 86.18, 91.74, 86.91, 86.25, 88.39, 87.64, 86.79, 93.73, 91.33, 91.95, 91.38, 91.59, 92.84, 89.98                      |
| queue.channel             | 20.46, 21.04, 21.26, 21.41, 21.92, 24.14, 21.03, 20.18, 20.17, 19.99, 19.95, 19.81, 19.96, 19.67, 19.73, 19.87, 20.62, 19.65, 20.1, 19.59                     |
| queue.tags                | 9.72, 9.5, 9.49, 9.42, 9.53, 9.36, 10.19, 9.47, 9.39, 9.36, 9.41, 9.36, 9.41, 9.31, 9.38, 9.33, 9.41, 9.37, 9.55, 9.38                                        |
| queue.tags.single         | 12.98, 12.83, 12.73, 12.76, 12.58, 12.42, 12.51, 12.26, 12.28, 12.23, 13.09, 14.55, 14.4, 14.67, 16.04, 14.71, 13.88, 12.81, 12.56, 12.32                     |
| calendar.month.first-page | 11.87, 11.62, 11.32, 11.22, 11.49, 12.77, 13.14, 13.26, 13.66, 14.4, 14.8, 14.82, 14.53, 13.91, 14.25, 14.54, 14.16, 13.89, 13.82, 13.71                      |
| calendar.month.all-pages  | 76.53, 74.04, 94.32, 80.05, 67.49, 69.71, 81.45, 81.05, 80.32, 79.92, 64.84, 62.54, 65.4, 65.7, 66.04, 63.77, 69.71, 67.36, 71.13, 67.07                      |
| calendar.week.all-pages   | 30.41, 30.36, 30.1, 30.66, 31.12, 31.69, 30.08, 30.37, 30.26, 31.28, 30.85, 30.33, 30.29, 30.85, 30.45, 29.51, 30.19, 33.66, 33.98, 31.44                     |
| publication.editor-state  | 0.89, 0.39, 0.35, 0.33, 0.32, 0.34, 0.34, 0.34, 0.32, 0.32, 0.31, 0.35, 0.34, 0.33, 0.37, 0.35, 0.36, 0.32, 0.3, 0.31                                         |
| inbox.all                 | 15.66, 15.38, 15.61, 14.74, 15.73, 15.93, 16.68, 17.23, 15.98, 16.59, 16.4, 16.15, 15.98, 15.18, 15.11, 14.61, 14.89, 14.78, 14.49, 14.49                     |
| inbox.unreplied           | 13.88, 13.63, 13.38, 13.22, 13.12, 12.93, 14.06, 14.18, 15.19, 15.12, 14.69, 14.27, 14.06, 13.47, 13.38, 13.03, 12.96, 12.85, 12.72, 15.22                    |
| inbox.search              | 8.73, 8.41, 9.26, 8.94, 8.74, 8.8, 8.4, 8.13, 8.2, 8.01, 8.15, 7.83, 7.87, 7.61, 7.72, 7.74, 7.67, 7.7, 7.57, 7.65                                            |
| performance.30d           | 71.21, 68.3, 69.18, 67.9, 66.06, 69.69, 68.46, 68.72, 68.42, 68.27, 70.85, 67.84, 65.66, 66.39, 66.11, 65.65, 71.69, 71.74, 73.52, 67.45                      |
| performance.365d          | 245.88, 252.79, 250.56, 259.54, 252.2, 251.28, 250.86, 245.74, 242.86, 251.53, 242.95, 244.05, 245.15, 249.13, 243.7, 250.41, 252.18, 253.84, 249.11, 246.5   |
| media.library.newest      | 2.79, 2.76, 2.72, 3.21, 3.29, 2.82, 2.74, 2.75, 2.73, 2.69, 2.69, 2.72, 2.69, 2.74, 2.74, 2.78, 2.7, 2.72, 2.72, 2.72                                         |
| media.library.name_asc    | 2.17, 2.15, 2.15, 2.15, 2.12, 2.13, 2.22, 2.2, 2.15, 2.17, 2.12, 2.18, 2.17, 2.11, 2.17, 2.13, 2.18, 2.11, 2.13, 2.17                                         |
| media.library.largest     | 2.16, 2.2, 2.2, 2.23, 2.19, 2.2, 2.32, 2.18, 2.2, 2.18, 2.21, 2.22, 2.18, 2.2, 2.22, 2.2, 2.18, 2.16, 2.13, 2.15                                              |
| media.library.search      | 1, 0.96, 1, 0.99, 1, 0.97, 1.02, 0.99, 0.97, 0.99, 0.99, 1.01, 0.98, 1.01, 1.01, 0.99, 1.03, 1, 1, 0.98                                                       |
| tags.list                 | 23.8, 24, 23.44, 24.03, 23.9, 24.31, 23.93, 24.14, 24.3, 24.81, 24.53, 23.91, 23.9, 23.7, 23.34, 23, 23.03, 23.02, 23.21, 23.22                               |
| search.body               | 5.07, 5.02, 5.08, 4.99, 4.93, 4.98, 4.96, 4.95, 5, 4.99, 4.97, 4.98, 5, 4.95, 4.99, 4.96, 4.96, 4.96, 4.96, 4.88                                              |
| search.title              | 4.58, 4.64, 4.62, 4.65, 4.63, 4.64, 4.69, 4.69, 4.72, 4.82, 4.79, 4.77, 4.69, 4.68, 4.7, 4.63, 4.64, 4.69, 4.67, 4.75                                         |
| overview.summaries        | 19.99, 20.26, 20.25, 20.43, 20.53, 20.58, 19.83, 19.39, 19.35, 20.28, 19.83, 20.14, 19.77, 19.91, 19.88, 20.28, 21.01, 20.8, 20.78, 20.76                     |

### PostgreSQL before, with statistics (3 runs; tag cases timed separately)

| Case                      | Runs (ms)                    |
| ------------------------- | ---------------------------- |
| queue.all.first-page      | 195.45, 205.28, 206.43       |
| queue.all.second-page     | 375.33, 334.34, 341.75       |
| queue.tab.scheduled       | 77.13, 76.39, 77.11          |
| queue.tab.draft           | 81.41, 79.74, 79.34          |
| queue.tab.published       | 137.9, 140.34, 142.82        |
| queue.tab.cancelled       | 76.33, 76.84, 76.42          |
| queue.sort.updated_desc   | 172.85, 171.3, 172.05        |
| queue.sort.updated_asc    | 183.15, 185.4, 174.73        |
| queue.sort.created_desc   | 169.54, 177.91, 196.63       |
| queue.sort.created_asc    | 13996.52, 13886.76, 14018.91 |
| queue.sort.scheduled_desc | 14751.8, 15860.4, 14470.41   |
| queue.sort.scheduled_asc  | 13751.97, 13779.5, 13773.51  |
| queue.channel             | 1782.4, 1744.38, 1746.17     |
| calendar.month.first-page | 870.53, 867.88, 872.81       |
| calendar.month.all-pages  | 5191.43, 5214.82, 5207.91    |
| calendar.week.all-pages   | 840.48, 843.98, 850.82       |
| publication.editor-state  | 4.33, 4.87, 4.45             |
| inbox.all                 | 31.35, 30.89, 31.12          |
| inbox.unreplied           | 29.6, 28.64, 28.23           |
| inbox.search              | 21.71, 22.17, 22.76          |
| performance.30d           | 72.87, 75.41, 82             |
| performance.365d          | 257.12, 253.08, 256.72       |
| media.library.newest      | 6.43, 5.9, 6.05              |
| media.library.name_asc    | 6.38, 6.36, 6.32             |
| media.library.largest     | 4.76, 4.76, 4.79             |
| media.library.search      | 3.71, 3.71, 3.72             |
| tags.list                 | 40.71, 39.88, 41.13          |
| search.body               | 19, 18.01, 18.6              |
| search.title              | 16.65, 16.83, 17.98          |
| overview.summaries        | 12.25, 11.72, 11.61          |

### PostgreSQL after (20 runs)

| Case                      | Runs (ms)                                                                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| queue.all.first-page      | 108.63, 106.48, 106.92, 104.3, 108.18, 103.83, 105.62, 105.5, 93.27, 93.92, 91.12, 92.79, 92.78, 90.4, 93.07, 93.75, 92.47, 93.14, 98.12, 95.48                |
| queue.all.second-page     | 192.92, 183.11, 192.52, 183.72, 188.96, 181.7, 188.8, 188.86, 182.47, 187.72, 180.33, 192.87, 335.91, 340.17, 341.31, 350.16, 340.4, 325.49, 323.34, 328.37    |
| queue.tab.scheduled       | 103.96, 102.58, 103.52, 103.48, 102.22, 103.17, 113.45, 106.07, 108.1, 111.48, 102.2, 102.06, 102.82, 105.51, 108.5, 104.03, 104.89, 102.6, 106.09, 110.95     |
| queue.tab.draft           | 108.87, 110.51, 106.07, 103.64, 103.69, 103.97, 103.6, 106.26, 104.11, 101.38, 106.78, 107.13, 102.3, 102.98, 105.49, 101.71, 103.82, 104.86, 102.16, 101.13   |
| queue.tab.published       | 129.45, 125.72, 126.63, 124.99, 126.09, 125.04, 127.7, 127.06, 124.53, 128.82, 127.03, 125.56, 128.24, 133.51, 128.54, 125.85, 125.11, 124.98, 126.89, 129.04  |
| queue.tab.cancelled       | 103.88, 101.37, 105.48, 101.74, 100.41, 101.76, 102.58, 105.56, 100.85, 100.51, 102.56, 101.17, 105.53, 100.28, 103.72, 103.84, 105.34, 124.73, 101.56, 102.27 |
| queue.sort.updated_desc   | 140.5, 138.06, 142.35, 140.2, 142.17, 140.12, 141.45, 141.15, 142.23, 143.07, 139.29, 144.03, 139.33, 139.06, 144.11, 147.47, 138.25, 138.72, 143.71, 139.03   |
| queue.sort.updated_asc    | 140.6, 137.93, 138.71, 150.48, 138.39, 140.4, 141.92, 142.14, 142.26, 140.21, 140.29, 139.33, 138.6, 138.99, 146.92, 138.29, 137.26, 136.46, 141.89, 152.02    |
| queue.sort.created_desc   | 97.51, 101.17, 103.06, 96.85, 99.52, 100.28, 97.49, 105.06, 100.81, 98.09, 97.21, 97.52, 96.46, 95.58, 95.37, 96.03, 96.09, 95.3, 96.86, 94.97                 |
| queue.sort.created_asc    | 96.66, 98.86, 98.31, 96.64, 99.38, 98.96, 101.3, 100.89, 97.29, 96.65, 97, 98.88, 98.98, 99.3, 102.61, 99.95, 98.77, 96.89, 99.15, 98.06                       |
| queue.sort.scheduled_desc | 142.93, 142.06, 144.86, 141.76, 142.1, 143.51, 142.09, 141.28, 145.57, 141.77, 142.84, 140.49, 141.3, 144.77, 147.01, 148.26, 147.62, 142.07, 146.6, 141.58    |
| queue.sort.scheduled_asc  | 141.87, 143.78, 143.48, 144.02, 148.79, 142.4, 145.17, 144.51, 144.15, 152.24, 143.63, 151.28, 151.1, 140.35, 139.04, 140.24, 138.2, 143.65, 142.39, 138.72    |
| queue.channel             | 35.84, 43.99, 36.75, 38.53, 35.58, 46.22, 38.96, 45.54, 36.73, 43.07, 35.48, 39.72, 37.68, 40.1, 38.34, 41.68, 37.43, 41.7, 36.98, 36.56                       |
| queue.tags                | 17.31, 17.19, 17.32, 17.81, 17.26, 17.32, 17.37, 17.29, 17.25, 17.19, 17.38, 19.16, 19.15, 17.85, 17.26, 17.25, 17.43, 17.32, 17.32, 18.27                     |
| queue.tags.single         | 25.63, 24.9, 24.32, 24.09, 24.69, 27.53, 27.02, 27.38, 25.76, 24.47, 24.38, 24.16, 24.01, 24.19, 24.3, 24.32, 23.82, 24.57, 25.04, 24.09                       |
| calendar.month.first-page | 19.95, 19.96, 20.04, 20.44, 20.27, 20.06, 19.89, 19.84, 19.8, 20.55, 20.03, 19.98, 20.65, 20.34, 22.36, 21.33, 20.44, 20.92, 21.02, 21.38                      |
| calendar.month.all-pages  | 124.01, 115.36, 114.45, 116.45, 117.15, 120.8, 121.03, 122.85, 115.88, 117.68, 116.96, 122.4, 121.07, 120.86, 116.55, 121.61, 124.09, 124.62, 118.2, 116.97    |
| calendar.week.all-pages   | 49.84, 50.09, 51.49, 55.77, 52.32, 52.24, 51.64, 50.82, 50.34, 51.11, 52.83, 52.41, 51.24, 50.24, 55.36, 50.22, 50.7, 51.62, 53.4, 52.55                       |
| publication.editor-state  | 4.17, 4.49, 4.22, 4.49, 4.45, 4.89, 4.47, 4.4, 3.27, 2.42, 2.4, 2.49, 2.61, 2.67, 2.82, 2.64, 2.64, 2.62, 2.38, 2.36                                           |
| inbox.all                 | 29.64, 30.44, 31.59, 29.35, 30.82, 29.47, 33.47, 29.38, 28.44, 27.98, 27.8, 27.62, 27.14, 27.43, 27.53, 27.68, 28.2, 27.6, 27.68, 28.25                        |
| inbox.unreplied           | 28.5, 47.38, 47.46, 46.69, 46.37, 46.77, 39.3, 39.79, 39.43, 39.2, 39.17, 39.01, 40.16, 39.61, 39.16, 38.86, 38.54, 38.52, 38.13, 38.77                        |
| inbox.search              | 19.34, 48.9, 47.99, 18.92, 19.11, 19.18, 48.43, 47.5, 18.88, 18.78, 18.77, 48.11, 47.43, 18.79, 18.65, 19, 47.74, 47.73, 18.82, 18.84                          |
| performance.30d           | 92.17, 90.61, 92.44, 90.7, 87.7, 89.2, 87.37, 88.84, 62.28, 63.11, 63.86, 63.23, 62.53, 64.26, 69.58, 67.37, 64.21, 61.7, 63.23, 68.21                         |
| performance.365d          | 250.06, 250.53, 253.4, 248.33, 250.9, 247.12, 245.34, 245.74, 247.24, 251.74, 259.79, 252.01, 242.98, 243.69, 252.96, 259.48, 244.32, 258.31, 258.33, 256.28   |
| media.library.newest      | 5.84, 5.59, 6.5, 5.55, 5.73, 5.91, 5.57, 5.49, 4.62, 4.51, 4.59, 4.45, 4.46, 4.5, 4.59, 4.42, 4.46, 4.43, 4.62, 4.6                                            |
| media.library.name_asc    | 5.56, 5.22, 5.37, 5.26, 5.23, 5.17, 5.69, 5.5, 5.28, 5.27, 5.07, 5.27, 5.23, 5.14, 5.11, 5.19, 5.22, 5.22, 5.22, 5.12                                          |
| media.library.largest     | 4.74, 4.74, 4.77, 4.82, 8.18, 7.95, 7.95, 8.1, 7.82, 7.92, 8.44, 7.86, 7.85, 7.85, 7.49, 7.55, 7.55, 7.61, 7.46, 7.49                                          |
| media.library.search      | 3.18, 3.06, 3.17, 3.16, 3.15, 3.17, 3.03, 7.34, 3.18, 3.14, 3.09, 3.08, 3.15, 3.19, 3.14, 3.23, 3.09, 3.1, 3.06, 3.12                                          |
| tags.list                 | 39.89, 40.42, 39.54, 39.24, 38.98, 39.93, 39.15, 39.25, 38.79, 39.61, 38.89, 41.64, 39.01, 38.7, 38.45, 38.72, 40.89, 38.97, 40, 38.8                          |
| search.body               | 17.78, 18.3, 18.11, 18.2, 18.13, 17.99, 18.39, 18.05, 17.75, 18.23, 17.86, 17.86, 17.62, 17.76, 18.09, 17.72, 18.31, 18.12, 18.68, 18.07                       |
| search.title              | 17.39, 16.42, 16.23, 16.04, 16.44, 18.12, 15.81, 15.82, 15.77, 16.99, 15.8, 16.41, 15.8, 16.52, 15.76, 15.63, 15.71, 15.7, 15.66, 16.05                        |
| overview.summaries        | 10.2, 10.27, 10.29, 10.86, 9.45, 9.43, 9.46, 9.95, 9.64, 9.46, 9.44, 9.51, 9.49, 9.46, 9.45, 9.44, 9.42, 9.76, 9.62, 9.96                                      |

### PostgreSQL before, no statistics (20 runs; analytics cases absent, see findings)

| Case                      | Runs (ms)                                                                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| queue.all.first-page      | 270.36, 268.98, 277.64, 271.82, 269.81, 270.33, 267.87, 275.01, 260.54, 260.49, 261.46, 267.02, 259.52, 265.51, 259.32, 266.11, 260.18, 260.74, 262.28, 262.61                     |
| queue.all.second-page     | 521.39, 528.28, 523.42, 519.96, 519.57, 517.98, 524.19, 512.83, 522.3, 529.39, 521.85, 517.65, 523.85, 533.68, 537.69, 537.21, 522.34, 518.66, 523.3, 516.87                       |
| queue.tab.scheduled       | 134.24, 515.24, 133.93, 512.37, 135.87, 513.96, 132.46, 512.91, 131.88, 509.88, 131.52, 514.55, 132.47, 509.58, 132.55, 512.43, 132.48, 511.9, 131.55, 508.88                      |
| queue.tab.draft           | 521.11, 515.98, 523.95, 512.03, 510.03, 510.85, 514.06, 510.54, 519.26, 506.94, 516.32, 514.26, 511.4, 512.19, 510.68, 515.97, 507.94, 518.3, 517.66, 522.7                        |
| queue.tab.published       | 2623.78, 2614.84, 2642.59, 2603.21, 2634.19, 2604.52, 2592.73, 2675.72, 2693.66, 2616.87, 2621.77, 2599.48, 2613.05, 2638.17, 2609.29, 2620.21, 2605.62, 2588.64, 2621.99, 2659.09 |
| queue.tab.cancelled       | 459.07, 456.37, 463.8, 458.31, 459.6, 465.36, 458.5, 458.75, 462.34, 459.77, 456.03, 457.73, 461.27, 465.31, 456.96, 458.27, 458.66, 461.35, 467.33, 465.13                        |
| queue.sort.updated_desc   | 267.87, 259.89, 259.88, 261.1, 271.14, 265.05, 264.12, 258.81, 263.86, 265.66, 260.18, 267.58, 272.11, 260.18, 262.92, 262.15, 258.01, 275.89, 261.29, 259.11                      |
| queue.sort.updated_asc    | 263.7, 258.99, 262.01, 258.52, 261.53, 260.37, 266.91, 264.82, 278.07, 260.49, 256.37, 263.82, 257.93, 261, 263.08, 268.19, 264.58, 259.81, 257.46, 264.61                         |
| queue.sort.created_desc   | 262.32, 265.7, 259.04, 272.43, 260.53, 266.04, 261.62, 271.68, 262.88, 262.9, 264.06, 269.88, 270.57, 262.83, 259.95, 279.2, 268.43, 264.96, 274.93, 263.63                        |
| queue.sort.created_asc    | 259.01, 269.18, 267.83, 261.15, 256.63, 260.5, 261.03, 265.33, 260.71, 272.14, 295.36, 271.99, 260.18, 258.28, 260.45, 263.58, 260.36, 265.97, 257.7, 264.53                       |
| queue.sort.scheduled_desc | 258.78, 263.58, 261.79, 262.44, 263.28, 264.4, 266.66, 264.25, 260.46, 265.45, 281.66, 269.93, 266.96, 264.66, 262.83, 263.88, 265.87, 262.18, 263.54, 262.86                      |
| queue.sort.scheduled_asc  | 259.29, 260.36, 263.97, 264.31, 261.34, 267.85, 269.55, 262.31, 259.81, 265.49, 269.63, 273.81, 259.07, 265.93, 266.31, 267.29, 263.27, 261.46, 266.99, 270.93                     |
| queue.channel             | 59.58, 566.18, 59.8, 67.33, 63.05, 570, 66.84, 573.45, 64.18, 61.31, 63.74, 71.47, 64.4, 63.35, 64.26, 72.52, 63.68, 68.5, 60.55, 61.72                                            |
| queue.tags                | 133.72, 137.14, 137.29, 139.41, 139.65, 135.36, 133.32, 132.63, 130.15, 147.99, 144.38, 141.2, 138.66, 133.55, 130.96, 130.9, 133.95, 133.91, 135.64, 138.34                       |
| queue.tags.single         | 146.77, 142.58, 138.84, 139.73, 146.83, 155.14, 144.52, 140.24, 141.74, 139.38, 142.21, 140.2, 139.61, 140.79, 140.72, 143.25, 139.04, 149.33, 148.45, 149.93                      |
| calendar.month.first-page | 35.61, 36.52, 37.49, 43.58, 40.8, 38.7, 36.54, 38.12, 36.01, 36.48, 35.68, 37.61, 36.86, 37.01, 37.55, 37.71, 38.12, 38.52, 38.11, 37.87                                           |
| calendar.month.all-pages  | 239.1, 220.18, 236.42, 231.28, 231.76, 228.07, 229.75, 223.02, 224.23, 229.42, 242.07, 235.99, 238.34, 238.32, 220.48, 227.87, 229.39, 252.8, 223.51, 245.51                       |
| calendar.week.all-pages   | 114.35, 114.45, 101.39, 101.15, 101.39, 99.93, 107.22, 105.81, 103.61, 100.58, 99.25, 104.81, 100.83, 100.54, 99.12, 103.06, 103.14, 104.92, 100.66, 96.57                         |
| publication.editor-state  | 4.43, 4.61, 4.35, 4.47, 4.52, 4.1, 4.22, 4.69, 2.54, 2.98, 2.44, 2.62, 2.66, 2.96, 3.11, 2.9, 2.67, 2.73, 2.74, 2.68                                                               |
| inbox.all                 | 140.76, 141.92, 144.36, 137.98, 143.34, 138.8, 144.48, 137.07, 144.69, 148.44, 139.86, 137.14, 137.27, 140.37, 143.48, 135.93, 136.87, 135.95, 139.3, 138.48                       |
| inbox.unreplied           | 139.09, 151, 145.67, 142.96, 143.27, 147.69, 139.32, 137.72, 135.78, 135.17, 137.1, 134.86, 136.87, 153.57, 150.91, 142.34, 148.88, 139.42, 137.6, 136.11                          |
| inbox.search              | 108.85, 112.42, 111.82, 115.53, 109.58, 107.23, 108.33, 108.52, 110.67, 106.94, 104.39, 105.65, 104.93, 107.68, 111.7, 106.27, 104.51, 103.61, 103.76, 104.3                       |
| media.library.newest      | 1911.61, 1891.64, 1872.71, 1859.77, 1856.26, 1860.43, 1857.67, 1861.25, 1851.88, 1859.89, 1878.31, 2204.57, 2251.17, 1998.86, 1999.14, 1873.65, 1885.64, 1869.72, 2012.26, 1877.53 |
| media.library.name_asc    | 1885.58, 1850.09, 1880.17, 2022.71, 1896.26, 1885.47, 2027.08, 1872.95, 1877.9, 1872.28, 1869.69, 1899.83, 2009.34, 1883.66, 1853.16, 1860.39, 1866.58, 1836.38, 1871.87, 1844.18  |
| media.library.largest     | 1764.8, 1785.81, 1758.46, 1766.22, 1743.48, 1703.75, 1718.96, 1721.08, 1928.91, 1845.27, 1723.45, 1712.12, 1701.58, 1715.66, 1743.8, 1731.3, 1717.81, 1711.18, 1779.7, 1768.21     |
| media.library.search      | 40.31, 36.31, 37.07, 34.91, 42.16, 36.09, 36.25, 34.26, 34.39, 35.32, 34.5, 34.96, 34.5, 36.55, 34.7, 36.08, 34.74, 40.31, 36.71, 33.89                                            |
| tags.list                 | 4168.97, 4241.7, 4169.55, 4423.59, 4272.7, 4172.6, 4397.47, 4104.46, 4131.25, 4158.93, 4104.64, 4219.11, 4154.38, 4479.3, 4143.74, 4101.91, 4077.41, 4127.56, 4178.05, 4131.78     |
| search.body               | 20.84, 20.2, 20.07, 20.25, 19.97, 23.22, 20.09, 19.68, 19.03, 19, 19.83, 19.22, 19.44, 19.61, 19.81, 19.84, 19.92, 20.05, 19.8, 19.96                                              |
| search.title              | 17.66, 17.95, 16.98, 17.21, 17.17, 16.92, 18.09, 16.99, 17.3, 17.08, 17.17, 16.89, 16.86, 17.36, 20.06, 17.88, 17.36, 17.4, 16.72, 16.63                                           |
| overview.summaries        | 6.22, 5.96, 5.84, 6, 4.55, 4.52, 4.78, 5.63, 5.06, 4.63, 4.57, 4.55, 4.55, 4.52, 4.82, 4.62, 4.61, 4.86, 4.75, 4.71                                                                |

---

# Follow-up (PR #474): queue interaction and planner statistics

Date: 2026-12-16. Companion to the round-2 record in
[#468](https://github.com/postdot/postdot/pull/468)
(`server-performance-2026-12-16.md` there); this file carries the two
follow-up fixes that round measured but did not make. Same machine rules:
shared desktop, `nice -n 15`, one heavy command at a time.

## Studio queue interaction at ~1,000 loaded rows

Method: `scripts/perf-interaction.ts` against a production-mode API + Studio
build serving the round-2 seeded SQLite database (5,000 posts, 15,000
publications), Chromium headless, Playwright tracing on. The queue is
switched to the per-channel view and pages are loaded until the agenda
height corresponds to ~1,000 publications (clicks during refetches can be
no-ops, so loading is measured by agenda height, verified pre-existing on
unmodified code). The list is then scrolled through, and gestures are timed
as in-page INP (click event to the second painted frame after it) plus
Playwright wall time and long tasks per gesture. Before and after ran
back-to-back on identical data; load average was 14–22 during before runs
and 3–17 during after runs, so absolute values carry that noise. Every run
is in the appendix. Loaded rows: before 1,042 in all runs; after 1,076–1,078.

What was wrong, in layers (each measured after the previous fix):

1. `AgendaRow` is memoized, but the page passed a fresh `actions` object and
   fresh callbacks per render, and the hooks behind them
   (`useProjectPublicationActions`, `useProjectAction`, `useActionError`)
   returned fresh functions per render. Fixed with `useCallback` through the
   hooks and a `useMemo` actions object in the page. Settled checkbox toggle
   long task: 883 ms → 76 ms after this layer (with the next one).
2. `visiblePublications` and its upstream derivations (flatMap of query
   pages, tag filter, queue filter, prioritization) were recomputed inline
   every render, so the agenda's section memo never hit and every item
   object was new. Fixed by memoizing the chain in the page.
3. The `selecting` prop flipped for every row when the first row was ticked,
   re-rendering the whole list for a checkbox-opacity change. It now rides a
   `data-selecting` attribute on the agenda root and a Tailwind
   `group-data-[selecting=true]` variant; rows no longer see the prop.
4. Even with renders eliminated, tab switches and page loads mounted or
   unmounted ~1,000 DOM rows (a 1,436 ms long task measured on tab-back).
   The agenda now windows its rendering: off-screen sections collapse to
   exact-height placeholders, visible sections render only items near the
   viewport (600 px overscan) with `li` spacers preserving total height, so
   scroll position and restoration keep working. Row heights are measured
   after commit and cached (all rows measure 44 px at desktop width; the
   cache absorbs other widths). Until the viewport is measured, everything
   renders, which keeps non-browser renderers and first paint unchanged.
   Keyboard navigation is native Tab order over rendered rows (the agenda
   has no arrow-key handling); focusing a row scrolls it into the window.
   Selection state lives in the page and is unaffected; the scroll-through
   in the measurement script found 1,056 distinct row keys of 1,078 loaded.

DOM rows at 1,000 loaded: 43–46 (after) versus 1,042–1,078 (before).

### Results (INP medians, ms)

| Gesture                     | Before (3 runs) | After (5 runs) |
| --------------------------- | --------------: | -------------: |
| Select first row checkbox   |         1,336.2 |           37.3 |
| Deselect first row checkbox |         1,491.6 |           27.9 |
| Tab: Scheduled              |           650.9 |           50.2 |
| Tab: All                    |         5,131.4 |           76.5 |
| Type in queue search        |            78.6 |           44.0 |

Before-state long tasks per gesture run 465–5,500 ms; after-state runs have
none except the post-fetch render on tab switches (103–217 ms task, which is
the fetched page rendering; INP by definition ends at the first paint after
input, so tab data visibility costs INP + API page time + that task). One
after run (tab All, load average ~17) recorded 103.3 ms INP; every other
after run is ≤ 82 ms. Search typing INP was already low before (the keypress
paints the input), but wall time to settle was 2.1–3.4 s before versus
131–372 ms after, because queued re-renders no longer block the main thread.

Post-merge check (2026-12-16, after merging #471's queue tab partition,
selection bar, and row marks into the windowed agenda; one run,
1,087 loaded rows, load average ~2–11): select
19.7 ms INP, deselect 28.2 ms, Tab Scheduled 50.8 ms, Tab All 52.7 ms,
search typing 39.9 ms, no long tasks on any gesture. The gains hold with
#471's behaviour inside the windowed list.

### Rework: windowing dropped (supersedes the measurements above)

DeepSeek's review found the windowing breaks find-in-page (unmounted rows
are invisible to Ctrl+F), screen-reader list sizes, tab order and focus,
and drifts at phone width (44 px assumed vs ~56 px two-line rows). The
windowed measurements above are kept as history; the shipped design is:
every row stays mounted behind `content-visibility: auto` with
`contain-intrinsic-size` 56 px below the `page-sm` breakpoint and 44 px at
it, memoization that actually holds (memoized project-access value and
shell, custom row equality that compares the due/signed-out sets through
each row's own publications), page size 50, and `startTransition` around
tab/filter/sort/view changes including the route updates behind them.

Method addition: `PERF_VIEWPORT_WIDTH=390` runs the same script at phone
width. Before-state is the windowed build at `123fd0a53` in a worktree,
after-state this branch; every run is in the appendix. Headline after
(final build, 1 run per width; the v2 build before it has 2 per width and
matches within noise): desktop select 40 ms, deselect 53 ms, Tab All
88 ms, search 54 ms — all under 100 ms. Mobile: select 33 ms, deselect
34 ms, Tab All 91 ms, search 52 ms. One gesture misses:
Tab Scheduled from All (leaving ~450 rows unmount) at 1.06–1.30 s INP on
both widths, scaling linearly with churned rows (155 loaded: 201 ms;
568: 794 ms at Tab All pre-transition). A CPU profile shows JS render is
~50 ms of it; the rest is Blink layout for the unmounting rows, and
disabling `content-visibility` does not change it (913 ms with, 1007 ms
without, one probe each). Bounding that gesture needs either windowing
(rejected above) or resetting the loaded scope per tab, which would break
#471's counts-from-loaded-rows identity; page size 50 bounds the
load-more and first-page gestures instead. Scroll-through after the
rework finds every loaded row at both widths (1,083 of 1,007+header rows
desktop, 1,083 mobile); the windowed build at 390 px found only 162
distinct row keys, confirming the phone-width drift. A browser test
(`queue-agenda-access.spec.ts`) asserts find-in-page reaches a far row,
Tab walks rows in order, and focus survives scrolling away and back.

## PostgreSQL planner statistics cannot be forgotten

Round 2 measured that PostgreSQL without planner statistics collapses on
tag-list and media reads (4.2 s and ~1.8 s medians) and that the analytics
history read did not finish at all. A maintained installation analyzes via
autovacuum, but two moments have no statistics worth the name: right after
migrations change the schema, and right after a bulk restore loads every
table in one transaction.

Fixes (reworked after review: no synchronous full-database `ANALYZE` on
the startup path, nothing silent for non-owner roles):

- `runMigrations` never analyzes. The server schedules a background refresh
  after it starts listening, for the tables the applied migrations touched
  (`tablesTouchedByMigrations` parses their SQL), with a 120 s statement
  timeout per table, duration logged, and each table verified against
  `pg_stat_user_tables.last_analyze` afterwards. Tables the connecting role
  does not own are skipped and named in a warning. Opt out with
  `POSTDOT_ANALYZE_AFTER_MIGRATIONS=false`.
- Transfer import analyzes its loaded tables synchronously after the load
  (the import process exits when done), same ownership skip + warning,
  same opt-out.
- A fresh transfer target needs no first analyze: the import's own
  post-load refresh covers it, and a server starting afterwards applied no
  migrations, so it analyzes nothing.
- `pg_dump`/`pg_restore` recovery cannot be hooked, so it is documented in
  the operations restore drill and the PostgreSQL page ("run `ANALYZE` on
  the restored database yourself before starting the server"), including
  the ownership requirement and the opt-out.

Tests:

- `migrations.test.ts` (PostgreSQL, visibly skipped without an engine):
  `runMigrations` alone leaves `last_analyze` null; the applied-migrations
  refresh populates it for `publications`; nothing applied, nothing
  analyzed. Plus a pure unit test for `tablesTouchedByMigrations`.
- `transfer.test.ts`: after import into PostgreSQL, `last_analyze` is
  populated for the loaded tables.

## Appendix: every interaction run

INP is in-page click-to-second-paint in milliseconds; wall is Playwright
click dispatch time; tasks are long tasks during the gesture in
milliseconds. Before runs (3): distinct-row scroll count is 0 there because the
pre-fix rows carry no row-key attribute; all loaded rows are in the DOM.
The raw per-run JSON files are not committed; these tables are the record. After runs 1–3 scrolled from
wherever the load clicks left the viewport (distinct counts 117–119);
runs 4–5 scroll from the top first (distinct 1,056 of 1,078 loaded).

### Before

| Run | Loaded rows | Gesture                     | INP ms | Wall ms | Long tasks ms    |
| --- | ----------: | --------------------------- | -----: | ------: | ---------------- |
| 1   |        1042 | select first row checkbox   | 1327.1 |  2163.3 | 1322             |
| 1   |        1042 | deselect first row checkbox | 1293.6 |  2574.5 | 76, 1270, 60     |
| 1   |        1042 | tab scheduled               |  681.2 |     989 | 673, 110         |
| 1   |        1042 | tab all                     | 5131.4 |  6288.1 | 5081             |
| 1   |        1042 | type in queue search        |     66 |  2235.1 | 675, 61, 643     |
| 2   |        1042 | select first row checkbox   | 1533.3 |  2553.8 | 73, 1526         |
| 2   |        1042 | deselect first row checkbox | 1672.3 |  2950.1 | 58, 1590, 85, 54 |
| 2   |        1042 | tab scheduled               |  650.9 |    1072 | 642, 146, 60     |
| 2   |        1042 | tab all                     | 5534.1 |  6877.3 | 5500             |
| 2   |        1042 | type in queue search        |    155 |  3372.2 | 1064, 136, 850   |
| 3   |        1042 | select first row checkbox   | 1336.2 |  2233.5 | 57, 1339         |
| 3   |        1042 | deselect first row checkbox | 1491.6 |  2424.7 | 1442             |
| 3   |        1042 | tab scheduled               |  472.1 |   799.9 | 465, 102         |
| 3   |        1042 | tab all                     | 3697.4 |  4818.3 | 3676             |
| 3   |        1042 | type in queue search        |   78.6 |  2071.6 | 622, 73, 613     |

### After

| Run | Loaded rows | Gesture                     | INP ms | Wall ms | Long tasks ms |
| --- | ----------: | --------------------------- | -----: | ------: | ------------- |
| 1   |        1076 | select first row checkbox   |   41.7 |   132.6 | —             |
| 1   |        1076 | deselect first row checkbox |   25.5 |    70.9 | —             |
| 1   |        1076 | tab scheduled               |     58 |   117.5 | 171           |
| 1   |        1076 | tab all                     |     82 |     160 | 75            |
| 1   |        1076 | type in queue search        |     44 |   195.2 | —             |
| 2   |        1078 | select first row checkbox   |   58.8 |   154.8 | 62            |
| 2   |        1078 | deselect first row checkbox |   43.1 |      75 | —             |
| 2   |        1078 | tab scheduled               |   51.5 |   117.5 | 217           |
| 2   |        1078 | tab all                     |  103.3 |   185.8 | 96            |
| 2   |        1078 | type in queue search        |     75 |     372 | 63            |
| 3   |        1076 | select first row checkbox   |   37.3 |    92.8 | —             |
| 3   |        1076 | deselect first row checkbox |   30.1 |    67.1 | —             |
| 3   |        1076 | tab scheduled               |   50.2 |   119.5 | 194           |
| 3   |        1076 | tab all                     |   76.5 |   131.9 | 72            |
| 3   |        1076 | type in queue search        |   41.4 |   199.4 | —             |
| 4   |        1078 | select first row checkbox   |   28.5 |    76.8 | —             |
| 4   |        1078 | deselect first row checkbox |   22.2 |    68.7 | —             |
| 4   |        1078 | tab scheduled               |   35.8 |    91.5 | 142           |
| 4   |        1078 | tab all                     |     64 |   121.6 | 59            |
| 4   |        1078 | type in queue search        |   47.2 |   235.1 | —             |
| 5   |        1078 | select first row checkbox   |   27.9 |      47 | —             |
| 5   |        1078 | deselect first row checkbox |   27.9 |    49.4 | —             |
| 5   |        1078 | tab scheduled               |   34.5 |    45.8 | 128           |
| 5   |        1078 | tab all                     |   64.4 |   117.6 | 60            |
| 5   |        1078 | type in queue search        |   34.6 |   143.6 | —             |

### Rework runs (windowed before at 123fd0a53; v1 = memo+content-visibility; v2 = +page 50 and transitions; final = +navigation inside transitions)

| State                                      | Loaded | Scrolled distinct | Gesture                     | INP ms | Wall ms | Long tasks ms |
| ------------------------------------------ | -----: | ----------------: | --------------------------- | -----: | ------: | ------------- |
| windowed before, desktop                   |   1087 |              1083 | select first row checkbox   |   30.2 |    59.5 | —             |
| windowed before, desktop                   |   1087 |              1083 | deselect first row checkbox |     29 |    36.6 | —             |
| windowed before, desktop                   |   1087 |              1083 | tab scheduled               |   56.8 |    95.7 | 52            |
| windowed before, desktop                   |   1087 |              1083 | tab all                     |   52.4 |    87.8 | —             |
| windowed before, desktop                   |   1087 |              1083 | type in queue search        |   36.2 |   150.3 | —             |
| windowed before, 390px                     |   1087 |               162 | select first row checkbox   |     28 |    37.6 | —             |
| windowed before, 390px                     |   1087 |               162 | deselect first row checkbox |   29.7 |    23.6 | —             |
| windowed before, 390px                     |   1087 |               162 | tab scheduled               |   42.6 |    74.2 | —             |
| windowed before, 390px                     |   1087 |               162 | tab all                     |   38.3 |    60.7 | —             |
| windowed before, 390px                     |   1087 |               162 | type in queue search        |     32 |   142.3 | —             |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | select first row checkbox   |   41.2 |     897 | —             |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | deselect first row checkbox |   57.7 |   957.5 | —             |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | tab scheduled               |  409.4 |   691.1 | 402           |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | tab all                     | 1386.6 |  2530.2 | 1355          |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | type in queue search        |   56.3 |  1575.1 | 437, 51, 436  |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | select first row checkbox   |   44.2 |   902.3 | —             |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | deselect first row checkbox |  161.9 |  1370.8 | 55, 95, 69    |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | tab scheduled               |  417.8 |   706.9 | 409           |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | tab all                     | 1408.9 |  2610.5 | 1377          |
| rework v1 (memo+CV, page 100), desktop     |   1007 |              1267 | type in queue search        |   67.9 |  1896.1 | 643, 62, 446  |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | select first row checkbox   |   28.4 |   571.5 | —             |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | deselect first row checkbox |   37.3 |   599.5 | —             |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | tab scheduled               |  330.1 |   556.7 | 328           |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | tab all                     | 1148.6 |  2083.6 | 1121          |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | type in queue search        |   44.5 |  1226.9 | 320, 323      |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | select first row checkbox   |     28 |   566.6 | —             |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | deselect first row checkbox |   35.9 |   590.6 | —             |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | tab scheduled               |  329.3 |   562.2 | 325           |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | tab all                     | 1096.9 |  2032.7 | 1071          |
| rework v1 (memo+CV, page 100), 390px       |   1079 |              1083 | type in queue search        |   45.6 |  1238.5 | 321, 322      |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | select first row checkbox   |   41.3 |   909.2 | —             |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | deselect first row checkbox |   51.3 |   939.2 | —             |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | tab scheduled               | 1266.9 |  1549.5 | 924, 328      |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | tab all                     |   88.6 |   148.1 | 80            |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | type in queue search        |   54.9 |  1554.5 | 435, 433      |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | select first row checkbox   |   39.6 |   853.2 | —             |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | deselect first row checkbox |     53 |   929.2 | —             |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | tab scheduled               | 1270.2 |  1542.4 | 939, 313      |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | tab all                     |   89.2 |   160.4 | 82            |
| rework v2 (+page 50, transitions), desktop |   1007 |              1267 | type in queue search        |     57 |  1562.3 | 436, 52, 435  |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | select first row checkbox   |   31.6 |   574.3 | —             |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | deselect first row checkbox |   36.2 |   580.8 | —             |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | tab scheduled               | 1092.8 |  1326.7 | 810, 278      |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | tab all                     |   93.4 |   150.3 | 86            |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | type in queue search        |   44.7 |  1240.1 | 325, 323      |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | select first row checkbox   |   30.6 |   572.1 | —             |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | deselect first row checkbox |   35.5 |   578.7 | —             |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | tab scheduled               | 1058.8 |  1292.4 | 788, 262      |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | tab all                     |   84.5 |     149 | 77            |
| rework v2 (+page 50, transitions), 390px   |   1079 |              1083 | type in queue search        |   43.7 |  1238.9 | 321, 324      |
| rework final (+nav in transition), desktop |   1007 |              1267 | select first row checkbox   |   40.3 |   855.2 | —             |
| rework final (+nav in transition), desktop |   1007 |              1267 | deselect first row checkbox |   53.1 |   957.5 | —             |
| rework final (+nav in transition), desktop |   1007 |              1267 | tab scheduled               | 1298.9 |  1564.5 | 945, 338      |
| rework final (+nav in transition), desktop |   1007 |              1267 | tab all                     |     88 |   150.1 | 81            |
| rework final (+nav in transition), desktop |   1007 |              1267 | type in queue search        |   54.1 |  1574.9 | 443, 442      |
| rework final (+nav in transition), 390px   |   1079 |              1083 | select first row checkbox   |   33.3 |   593.6 | —             |
| rework final (+nav in transition), 390px   |   1079 |              1083 | deselect first row checkbox |   34.3 |   591.1 | —             |
| rework final (+nav in transition), 390px   |   1079 |              1083 | tab scheduled               | 1145.6 |  1386.2 | 856, 283      |
| rework final (+nav in transition), 390px   |   1079 |              1083 | tab all                     |   90.6 |   148.6 | 83            |
| rework final (+nav in transition), 390px   |   1079 |              1083 | type in queue search        |   51.6 |  1279.2 | 329, 329      |
| rework v1 scale 120 target, desktop        |    155 |               177 | select first row checkbox   |     25 |   143.2 | —             |
| rework v1 scale 120 target, desktop        |    155 |               177 | deselect first row checkbox |   67.8 |   128.1 | —             |
| rework v1 scale 120 target, desktop        |    155 |               177 | tab scheduled               |   63.3 |   117.5 | 60            |
| rework v1 scale 120 target, desktop        |    155 |               177 | tab all                     |    201 |   358.2 | 180           |
| rework v1 scale 120 target, desktop        |    155 |               177 | type in queue search        |   29.1 |   229.7 | —             |
| rework v1 scale 500 target, desktop        |    568 |               720 | select first row checkbox   |   33.8 |   463.5 | —             |
| rework v1 scale 500 target, desktop        |    568 |               720 | deselect first row checkbox |   36.9 |   503.5 | —             |
| rework v1 scale 500 target, desktop        |    568 |               720 | tab scheduled               |  226.4 |   381.1 | 220           |
| rework v1 scale 500 target, desktop        |    568 |               720 | tab all                     |    794 |  1372.6 | 768           |
| rework v1 scale 500 target, desktop        |    568 |               720 | type in queue search        |   41.8 |   745.3 | 154, 155      |
