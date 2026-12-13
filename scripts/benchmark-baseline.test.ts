import { describe, expect, it } from 'bun:test'

import {
    formatBytes,
    kibToMib,
    median,
    percentile,
    renderMarkdown,
    round2,
    summarize,
    type BaselineReport,
} from './benchmark-baseline'

describe('median', () => {
    it('returns the middle value for an odd number of samples', () => {
        expect(median([3, 1, 2])).toBe(2)
    })

    it('averages the two middle values for an even number of samples', () => {
        expect(median([4, 1, 3, 2])).toBe(2.5)
    })

    it('rejects an empty sample set', () => {
        expect(() => median([])).toThrow('median requires at least one sample')
    })
})

describe('percentile', () => {
    const values = Array.from({ length: 100 }, (_, index) => index + 1)

    it('picks the nearest-rank sample for p50 and p95', () => {
        expect(percentile(values, 0.5)).toBe(50)
        expect(percentile(values, 0.95)).toBe(95)
    })

    it('returns the only sample for a single value', () => {
        expect(percentile([7], 0.95)).toBe(7)
    })

    it('clamps fraction 0 to the minimum sample', () => {
        expect(percentile([5, 3, 9], 0)).toBe(3)
    })

    it('rejects an empty sample set', () => {
        expect(() => percentile([], 0.5)).toThrow('percentile requires at least one sample')
    })
})

describe('summarize', () => {
    it('computes count, min, p50, p95, max and mean rounded to two decimals', () => {
        expect(summarize([4, 1, 3, 2])).toEqual({
            count: 4,
            min: 1,
            p50: 2,
            p95: 4,
            max: 4,
            mean: 2.5,
        })
    })

    it('rejects an empty sample set', () => {
        expect(() => summarize([])).toThrow('summarize requires at least one sample')
    })
})

describe('formatting helpers', () => {
    it('rounds to two decimals', () => {
        expect(round2(1.234)).toBe(1.23)
        expect(round2(2.5)).toBe(2.5)
    })

    it('formats bytes as B, KiB or MiB', () => {
        expect(formatBytes(512)).toBe('512 B')
        expect(formatBytes(1024)).toBe('1 KiB')
        expect(formatBytes(1536)).toBe('1.5 KiB')
        expect(formatBytes(5 * 1024 * 1024)).toBe('5 MiB')
        expect(formatBytes(5_525_662)).toBe('5.27 MiB')
    })

    it('converts KiB to MiB', () => {
        expect(kibToMib(1024)).toBe(1)
        expect(kibToMib(150 * 1024)).toBe(150)
    })
})

function sampleReport(): BaselineReport {
    return {
        schemaVersion: 1,
        benchmark: 'postdot-baseline',
        environment: {
            bunVersion: '1.4.5',
            bunRuntimeVersion: '1.4.5',
            os: 'Linux',
            osRelease: '7.3.8-arch1-1',
            platform: 'linux',
            arch: 'x64',
            cpuModel: 'AMD Ryzen 7 5800X 8-Core Processor',
            cpuCount: 16,
            loadAverage: [0.5, 0.4, 0.3],
            gitCommit: '0951bc95abc123',
            gitBranch: 'perf/baseline-benchmark-suite',
            nice: 15,
            generatedAt: '2026-12-13T00:00:00.000Z',
        },
        artifacts: {
            apiDistEntryBytes: 5 * 1024 * 1024,
            apiDistTotalBytes: 17 * 1024 * 1024,
            webDistTotalBytes: 10 * 1024 * 1024,
            webInitialJavaScript: {
                entryScreen: '/login',
                files: ['entry.js', 'login.js'],
                rawBytes: 200 * 1024,
                gzipBytes: 60 * 1024,
            },
            docsDistTotalBytes: null,
        },
        startupAndMemory: {
            runs: 5,
            coldStartMilliseconds: { samples: [800, 810, 820, 830, 840], median: 820 },
            idleRssMib: { samplesMib: [100, 101, 102, 103, 104], medianMib: 102 },
            publicationJobPeakRssMib: {
                samplesMib: [150, 151, 152, 153, 154],
                medianMib: 152,
                medianIncreaseMib: 50,
            },
        },
        migrations: {
            migrationsFolder: 'packages/db/migrations',
            migrationCount: 59,
            runs: 5,
            inMemory: {
                samplesMilliseconds: [100, 110, 120, 130, 140],
                summary: summarize([100, 110, 120, 130, 140]),
            },
            onDisk: {
                samplesMilliseconds: [200, 210, 220, 230, 240],
                summary: summarize([200, 210, 220, 230, 240]),
            },
        },
        httpLoad: {
            serverCommand: 'bun apps/api/dist/index.js',
            warmupRequests: 20,
            rssUnderLoadKib: { samples: [120 * 1024, 130 * 1024], max: 130 * 1024 },
            rssAfterLoadKib: 125 * 1024,
            peakRssKib: 140 * 1024,
            cells: [
                {
                    path: '/health',
                    mode: 'sequential',
                    requests: 200,
                    concurrency: 1,
                    wallMilliseconds: 2000,
                    requestsPerSecond: 100,
                    latencyMilliseconds: summarize([10, 20, 30]),
                    samplesMilliseconds: [10, 20, 30],
                    statusCodes: { '200': 200 },
                },
                {
                    path: '/ready',
                    mode: 'concurrent',
                    requests: 200,
                    concurrency: 25,
                    wallMilliseconds: 1000,
                    requestsPerSecond: 200,
                    latencyMilliseconds: summarize([5, 15, 25]),
                    samplesMilliseconds: [5, 15, 25],
                    statusCodes: { '200': 180, '503': 20 },
                },
            ],
        },
        docker: { status: 'not-measured', image: 'postdot:local', reason: 'no local image' },
        footprint: { note: 'raw measure-footprint output' },
        method: {
            command: 'bun run scripts/benchmark-baseline.ts --out report.json',
            footprintScript: 'scripts/measure-footprint.ts',
            loadRequests: 200,
            loadConcurrency: 25,
            migrationRuns: 5,
            notes: ['first note'],
        },
    }
}

describe('renderMarkdown', () => {
    it('renders every report section with the recorded values', () => {
        const markdown = renderMarkdown(sampleReport())

        expect(markdown).toContain('# Postdot performance baseline')
        expect(markdown).toContain('| Bun version | 1.4.5 (runtime 1.4.5) |')
        expect(markdown).toContain('AMD Ryzen 7 5800X 8-Core Processor (16 cores)')
        expect(markdown).toContain(
            '| Git commit | 0951bc95abc123 (branch perf/baseline-benchmark-suite) |'
        )
        expect(markdown).toContain('| Nice level | 15 |')
        expect(markdown).toContain('5 MiB (5242880 bytes)')
        expect(markdown).toContain('| apps/docs/dist (total) | not built |')
        expect(markdown).toContain('## Startup and memory (median of 5 runs)')
        expect(markdown).toContain(
            '| API cold start to /health | 820 ms (samples: 800, 810, 820, 830, 840 ms) |'
        )
        expect(markdown).toContain(
            '| Peak RSS during a publication job | 152 MiB (+50 MiB vs before the job) |'
        )
        expect(markdown).toContain('All 59 migrations from `packages/db/migrations`')
        expect(markdown).toContain(
            '| /health | sequential | 200 | 1 | 20 ms | 30 ms | 20 ms | 100 | 200 x 200 |'
        )
        expect(markdown).toContain(
            '| /ready | concurrent | 200 | 25 | 15 ms | 25 ms | 15 ms | 200 | 200 x 180, 503 x 20 |'
        )
        expect(markdown).toContain(
            'RSS under load: max 130 MiB across 2 samples, after load 125 MiB, peak VmHWM 140 MiB.'
        )
        expect(markdown).toContain(
            '`postdot:local`: not measured (no local image); pass `--with-docker` to build it'
        )
        expect(markdown).toContain('## Method and reproduction')
    })

    it('renders a measured docker image size', () => {
        const report = sampleReport()
        report.docker = { status: 'measured', image: 'postdot:local', sizeBytes: 227_000_000 }
        const markdown = renderMarkdown(report)
        expect(markdown).toContain(
            `\`postdot:local\`: ${formatBytes(227_000_000)} (227000000 bytes) from local \`docker image inspect\``
        )
    })

    it('keeps the report free of em dashes and the banned word "instance"', () => {
        const markdown = renderMarkdown(sampleReport())
        expect(markdown).not.toContain('—')
        expect(markdown).not.toContain('instance')
    })
})
