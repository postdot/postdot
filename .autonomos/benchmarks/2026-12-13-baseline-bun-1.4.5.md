# Postdot performance baseline

- Benchmark: `postdot-baseline` (schema v1)
- Generated at: 2026-12-13T00:26:08.191Z
- Command: `bun run scripts/benchmark-baseline.ts --out .autonomos/benchmarks/2026-12-13-baseline-bun-1.4.5.json`

## Environment

| Field | Value |
| --- | --- |
| Bun version | 1.4.5 (runtime 1.4.5) |
| OS | Linux 7.3.8-arch1-1 |
| Platform / arch | linux / x64 |
| CPU | AMD Ryzen 7 5800X 8-Core Processor (16 cores) |
| Load average (1/5/15 min) | 4.56, 5.22, 2.96 |
| Git commit | 0951bc95fbd234b520f68fca62c3036d2bc1a496 (branch baseline-benchmark-suite) |
| Nice level | 15 |

## Artifact sizes

| Artifact | Size |
| --- | --- |
| apps/api/dist/index.js (bundle entry) | 5.27 MiB (5525662 bytes) |
| apps/api/dist (total) | 17.43 MiB |
| apps/web/dist (total) | 9.81 MiB |
| apps/web/dist initial JS raw (/login entry graph, 21 files) | 524.15 KiB |
| apps/web/dist initial JS gzip | 165.53 KiB |
| apps/docs/dist (total) | not built |

## Startup and memory (median of 5 runs)

| Metric | Value |
| --- | --- |
| API cold start to /health | 529.03 ms (samples: 570.1, 528.2, 536.34, 529.03, 525.93 ms) |
| Idle RSS | 130.13 MiB (samples: 130.38, 130.13, 129.9, 129.99, 131.84 MiB) |
| Peak RSS during a publication job | 53.86 MiB (+3.38 MiB vs before the job) |

## Database migrations

All 59 migrations from `packages/db/migrations` on a fresh SQLite database, 5 runs per target.

| Target | Min | Median (p50) | p95 | Max | Mean |
| --- | --- | --- | --- | --- | --- |
| In-memory SQLite | 160.78 ms | 161.9 ms | 167.6 ms | 167.6 ms | 162.82 ms |
| On-disk SQLite (temp file) | 161.12 ms | 163.06 ms | 164.53 ms | 164.53 ms | 162.91 ms |

- In-memory samples (ms): 167.6, 161.65, 162.16, 160.78, 161.9
- On-disk samples (ms): 164.53, 163.06, 162.3, 161.12, 163.54

## HTTP throughput and latency under load

Ephemeral API process started by this script (`bun apps/api/dist/index.js` on 127.0.0.1 with a throwaway SQLite database), 20 warmup requests, then 200 requests per cell.

| Endpoint | Mode | Requests | Concurrency | p50 | p95 | Mean | req/s | Status codes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| /health | sequential | 200 | 1 | 0.1 ms | 0.13 ms | 0.1 ms | 9999.11 | 200 x 200 |
| /health | concurrent | 200 | 25 | 1.13 ms | 1.84 ms | 1.24 ms | 18786.19 | 200 x 200 |
| /ready | sequential | 200 | 1 | 0.1 ms | 0.23 ms | 0.15 ms | 6814.35 | 200 x 200 |
| /ready | concurrent | 200 | 25 | 1.51 ms | 2.17 ms | 1.52 ms | 15517.25 | 200 x 200 |

- RSS under load: max 155.41 MiB across 25 samples, after load 155.2 MiB, peak VmHWM 155.2 MiB.

## Docker image

- `postdot:local`: 216.35 MiB (226855964 bytes) from local `docker image inspect`

## Method and reproduction

- Artifact sizes, cold start, idle RSS and publication job peak RSS are produced by invoking scripts/measure-footprint.ts (median of 5 API runs plus the publication job fixture).
- HTTP load runs against an ephemeral API process started by this script on an ephemeral port with a throwaway SQLite database; the process is stopped in a finally block and no other process is touched. Warmup: 20 requests; then 200 sequential and 200 concurrent (25 at a time) requests per endpoint.
- Migration timing calls runMigrations from @postdot/db on fresh SQLite databases, 5 runs per target.
- Docker image size is read from the local Docker daemon with docker image inspect; no image is built unless --with-docker is passed.
- Footprint metrics come from `scripts/measure-footprint.ts`; its raw JSON report is embedded under `footprint` in the JSON file.
- Reproduce: `bun run --cwd apps/api build && bun run --cwd apps/web build && nice -n 15 bun run scripts/benchmark-baseline.ts --out <name>.json` (writes `<name>.json` and `<name>.md`).
