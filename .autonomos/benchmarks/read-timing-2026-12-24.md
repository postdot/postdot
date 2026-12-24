# Reads of the main screens, 24 December 2026

`scripts/perf-scale-seed.ts` (SQLite, 5,000 posts, 15,000 publications, 18 months of history), then
`scripts/perf-api-timing.ts --runs 12`: time of the whole HTTP answer on a developer machine, warm
median in milliseconds.

| Read                         | Before | After |
| ---------------------------- | -----: | ----: |
| queue.all.first-page         |     87 |    44 |
| queue.tab.scheduled          |     33 |    22 |
| queue.tab.draft              |     37 |    27 |
| queue.tab.published          |     41 |    31 |
| queue.sort.created_asc       |     25 |    13 |
| queue.load-more.with-summary |     54 |    44 |
| calendar.month.all-pages     |    144 |   147 |
| overview                     |     18 |    20 |
| notifications.project        |     35 |    36 |
| performance.30d              |     60 |    64 |
| performance.365d             |    165 |   169 |
| search.body                  |      7 |     6 |

## What changed

The counts of the list tabs joined every publication to its post and its working draft only to leave
out the posts in the trash. They now list the few posts to leave out: 26 ms became 10 ms for the
query alone. It runs each time the list or the calendar opens.

## What was left alone

- The page of the list keeps its joins: its order follows the last change of the post and its draft.
- A year of analytics is 3.4 MB of JSON and 76 KB once compressed, which every client accepts.
- Notifications take 35 ms with 11,900 unread entries, far beyond real use.

PostgreSQL was not timed. Its tests run in CI.
