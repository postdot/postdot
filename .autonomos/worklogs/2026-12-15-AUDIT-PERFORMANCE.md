# AUDIT-PERFORMANCE Studio experience audit: the Performance page

Outcome: the performance lot closes on what still reproduced at `main` (`dc55801ab`, audit step 4).
R2 was already closed; R1 and R3 held. This pass changed the page's toolbar, its actions and one
sentence, and no measured number moved.

## What reproduced at HEAD

| ID  | Reproduced | Evidence                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | partly     | The two disclaimer paragraphs were deleted by the vocabulary pass (`44cb6323d`, 2026-11-14) and are absent from all 21 catalogs. Still open: the page had no toolbar — the engagement `Filter` floated on a line of its own _above_ its heading while the publishing controls sat at the end of theirs — and the period button printed the raw project zone (`Last 30 days Europe/Paris`). |
| R2  | no         | `isReportEmpty` renders one `EmptyState`, `visibleCounterKeys` hides non-published counters at zero and the comparison line is skipped for a zero counter. Rendered at 1440 and 390: one state, no zeros, no `0 vs previous period`.                                                                                                                                                       |
| R3  | yes        | The platform list was stated twice — `performance_never_published_description` in the empty state and `performance_empty_description` in a paragraph under `Latest engagement by post and channel` — and a third, unused copy of it (`performance_description`) sat in every catalog. The list also omitted X, whose channel analytics the page already lists.                             |

## Decisions

- **One toolbar, at the head of the numbers it narrows.** `PerformanceSectionHeader` is the page's
  own row: the section heading on the left says what the numbers are, the controls that narrow them
  sit at its trailing edge, and it wraps to the trailing edge on a phone. Both tabs use it.
  A single page-level bar above the tabs was rejected: on the engagement tab it would sit above
  `Account overview`, which tags do not narrow, so the bar would have claimed a filter scope the
  measures do not have — the same lie R1 was fixing. `Account overview` therefore keeps its place
  above the rows, and the bar stays with the cohort it filters.
- **Export CSV moved beside the tags it ships.** It was a page-header action visible on both tabs,
  although `readPerformanceCsv` exports saved engagement readings. That is why the removed
  disclaimer had to say "Tags and CSV apply to saved engagement". It now sits in the engagement
  row next to `Filter` and leaves with that tab, so the interface says it by position. The page
  header keeps only its title; the page has no page-level action, which ANA-01 allows.
- **The zone moved off the period.** The period control says the period; the dates it derives carry
  the zone they are read in, once, through the shared `projectZoneSuffix`: named only when the
  project's offset differs from the viewer's, never as a bare `UTC`. This is the same rule
  (PUB-05) Studio already applies to scheduled times, and it keeps COH-04 satisfied.
- **The platform limitation is stated once, where it applies: the empty engagement state.** The
  paragraph under the heading is gone, and so are the two duplicate catalog keys. The surviving
  sentence now names X, which has reported channel analytics since the X lot while the list still
  said otherwise, and it no longer says "here" — a narrower sentence that fits the copy-length
  budget for a `description`.
- **R2 left alone.** It is closed; nothing about the empty report needed a second fix.
- **What is measured did not change.** No request, query key, period, tag filter, counter, bucket,
  destination row or CSV column was touched. The numbers in every render come from the same reads.

## Validation

- `bun run verify:changed` → 12/12 steps, including 13 changed browser scenarios.
- i18n guardrails (compile, coverage, vocabulary, copy length) → passed on all 21 locales.
- `apps/web` unit tests (706 pass), `tsc --noEmit`, `oxlint --deny-warnings` → passed.
- Browser: `delivery-analytics` (8) and `performance-insights` (5), neither removed, none retried.
  Three assertions changed with the surface they cover:
    - `Export CSV` is now expected absent while `Publishing` is active and present again on
      `Engagement` — it pins the moved action instead of the old header placement, and it is
      stronger than the assertion it replaces, which allowed the button on either tab.
    - The period control is expected to name only the period, and the dates to carry the zone
      once. `delivery-analytics.spec.ts` now declares `timezoneId: 'UTC'` so that expectation
      depends on the two offsets rather than on the machine running the suite.
    - The platform list is expected exactly once in the empty state and absent once results load.
- Rendered at 1440 and 390 px, light and dark: a month across LinkedIn, Bluesky, Mastodon, DEV.to
  and a manual channel with tags, an account overview and 167 recorded outcomes, plus an empty
  installation. `scrollWidth <= innerWidth` held at every size.

## Open, not fixed here

- At 390 px the `By channel` table breaks its `Unconfirmed` column header inside the word, in a
  fixed quarter-width column. It is a table layout defect outside R1–R3 and needs its own decision
  (a shorter header, or a two-column stack on phones).
- `delivery_reload` ("Refresh") and `performance_refresh` ("Refresh") are two keys for the same
  word, and `realtime_refreshing` / `performance_refreshing` repeat for "Refreshing…". One word
  per concept (WAY-04), one cleanup.
