# Scripts

Repository-wide tooling. Each script documents its usage in its header comment.

## Performance reruns

Before a release, rerun the scale measurements to confirm the main screens stay
fast on a busy project, not only on the demo seed. Three scripts work together:

1. `perf-scale-seed.ts` seeds one project at realistic scale: 12 channels on real
   built-in profiles, 5,000 posts over the 18 months past and 3 months ahead,
   15,000 publications in mixed states (published, scheduled, planned, ready,
   failed, ambiguous, cancelled, drafts), thread posts, 2,000 media assets,
   tags, inbox comments with replies, provider analytics snapshots and 18 months
   of audit facts. SQLite by default, PostgreSQL via `--postgres-url`:

    ```sh
    bun scripts/perf-scale-seed.ts --sqlite /tmp/postdot-perf-scale.sqlite
    bun scripts/perf-scale-seed.ts --postgres-url postgres://localhost:5432/perf
    ```

    The seed is deterministic (seeded PRNG, UUID-shaped ids) and creates a
    sign-in account (`scale@example.invalid` / `scale-perf-password-2026`) so the
    timing and interaction scripts can authenticate over HTTP.

2. `perf-api-timing.ts` boots the API against the seeded database, signs in, and
   times the endpoints the Studio and phone call on their main screens (queue
   pages and tab counts, calendar month and week traversals, overview, inbox,
   performance, publication detail, search), cold (first call per case) and warm
   (median and p95 over `--runs`, default 20):

    ```sh
    bun scripts/perf-api-timing.ts --sqlite /tmp/postdot-perf-scale.sqlite --runs 20 --out /tmp/perf.json
    ```

    The `queue.load-more.*` and `calendar.*-skip-summary` cases time the cursor
    pages with and without the summary counts, which is the before/after of the
    `includeSummary` list option.

3. `perf-interaction.ts` measures Studio gestures (tab switches, row checkbox,
   search typing) as in-page input-to-paint latency against a running
   installation serving the seeded database:

    ```sh
    PERF_BASE_URL=http://127.0.0.1:PORT PERF_EMAIL=scale@example.invalid \
      PERF_PASSWORD=scale-perf-password-2026 PERF_PROJECT_ID=scale-project \
      bun scripts/perf-interaction.ts
    ```

    Serve the seeded database with the production Studio build: build
    `apps/web`, then start the API with `DB_FILE_NAME` pointing at the seeded
    file and `POSTDOT_WEB_ENABLED=true` (the integrated server serves
    `apps/web/dist`).

The older round-2 scripts (`perf-seed.ts`, `perf-measure.ts`, `perf-explain.ts`)
measure store-level reads on their own smaller seed; their measurements and
method live in `.autonomos/benchmarks/`.
