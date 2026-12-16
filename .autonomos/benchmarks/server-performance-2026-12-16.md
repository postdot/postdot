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
