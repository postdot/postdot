# Server performance, round 2 follow-up: queue interaction and planner statistics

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

## PostgreSQL planner statistics cannot be forgotten

Round 2 measured that PostgreSQL without planner statistics collapses on
tag-list and media reads (4.2 s and ~1.8 s medians) and that the analytics
history read did not finish at all. A maintained installation analyzes via
autovacuum, but two moments have no statistics worth the name: right after
migrations change the schema, and right after a bulk restore loads every
table in one transaction.

Fixes:

- `runMigrations` runs `ANALYZE` on PostgreSQL whenever it applied at least
  one migration (`packages/db/src/migrations.ts`, shared
  `analyzePostgresStatistics` helper; SQLite no-ops).
- Transfer import runs the same `ANALYZE` after its load transaction commits
  (`packages/db/src/transfer/database-transfer.ts`).
- `pg_dump`/`pg_restore` recovery cannot be hooked, so it is documented in
  the operations restore drill and the PostgreSQL page ("run `ANALYZE` on
  the restored database yourself before starting the server"), and the
  SQLite-only maintenance error for the PostgreSQL profile says the same.

Tests (both fail on the pre-fix code, pass after):

- `migrations.test.ts`: a fresh PostgreSQL database migrated through
  `runMigrations` has `last_analyze` populated for `publications`.
- `transfer.test.ts`: after import into PostgreSQL, the same holds.

## Appendix: every interaction run

INP is in-page click-to-second-paint in milliseconds; wall is Playwright
click dispatch time; tasks are long tasks during the gesture in
milliseconds. Before runs: `perf-int-before-{1,2,3}.json` (distinct-row
scroll count is 0 there because the pre-fix rows carry no row-key
attribute; all loaded rows are in the DOM). After runs 1–3 scrolled from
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
