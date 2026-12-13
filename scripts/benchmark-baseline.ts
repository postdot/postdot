/**
 * Repeatable performance baseline for Postdot (recorded on origin/main before the
 * optimization wave and before Bun 1.5 native compilation).
 *
 * Usage:
 *   bun run scripts/benchmark-baseline.ts [--out <name>.json] [--json]
 *       [--with-docker] [--docker-image <name>]
 *       [--load-requests 200] [--load-concurrency 25] [--migration-runs 5]
 *
 * The script prints a Markdown summary to stdout (or JSON with --json) and, when
 * --out is given, writes the JSON report next to a Markdown report so later runs
 * can diff against the baseline directly. Artifact sizes, cold start, idle RSS and
 * the publication job peak RSS are produced by invoking scripts/measure-footprint.ts;
 * the HTTP load runs against an ephemeral API process that this script starts and
 * stops in a finally block. Every fetch and subprocess is time-bounded, and
 * SIGINT/SIGTERM kill only spawned children and remove the temp directory.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { cpus, loadavg, release, tmpdir, type as osType } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'

import type { Subprocess } from 'bun'

const MIGRATION_RUNS_DEFAULT = 5
const LOAD_REQUESTS_DEFAULT = 200
const LOAD_CONCURRENCY_DEFAULT = 25
const LOAD_WARMUP_REQUESTS = 20
const HEALTH_TIMEOUT_MILLISECONDS = 15_000
const REQUEST_TIMEOUT_MILLISECONDS = 5_000
const FOOTPRINT_TIMEOUT_MILLISECONDS = 120_000
const DEFAULT_DOCKER_IMAGE = 'postdot:local'
const BENCHMARK_DOCKER_TAG = 'postdot:baseline-bench'
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const

const repoRoot = join(import.meta.dir, '..')

type PipeChild = Subprocess<'ignore', 'ignore', 'pipe'>

/** A spawned child this script owns and may kill on shutdown. */
interface TrackedProcess {
    readonly pid: number
    readonly exitCode: number | null
    readonly exited: Promise<number>
    kill(signal?: number | string): void
}

const activeChildren = new Set<TrackedProcess>()
let activeTempDirectory: string | null = null
let signalCleanupRunning = false

function trackChild<T extends TrackedProcess>(child: T): T {
    activeChildren.add(child)
    void child.exited.then(() => {
        activeChildren.delete(child)
    })
    return child
}

type KillSignal = 'SIGINT' | 'SIGTERM' | 'SIGKILL'

/** All descendant PIDs of a root PID, read from /proc (empty when /proc is unavailable). */
function descendantPids(rootPid: number): number[] {
    const parentOf = new Map<number, number>()
    try {
        for (const entry of readdirSync('/proc')) {
            if (!/^\d+$/.test(entry)) continue
            try {
                const text = readFileSync(`/proc/${entry}/stat`, 'utf8')
                // After the comm column, rest[0] is field 3 (state) and rest[1] is field 4 (ppid).
                const rest = text.slice(text.lastIndexOf(')') + 2).split(' ')
                parentOf.set(Number(entry), Number(rest[1]))
            } catch {
                // The process vanished between readdir and read.
            }
        }
    } catch {
        return []
    }
    const found: number[] = []
    const queue = [rootPid]
    while (queue.length > 0) {
        const pid = queue.pop()!
        for (const [childPid, ppid] of parentOf) {
            if (ppid === pid) {
                found.push(childPid)
                queue.push(childPid)
            }
        }
    }
    return found
}

/** The root PID plus its descendants; collected while the root is still alive. */
function collectTreePids(rootPid: number): number[] {
    return [rootPid, ...descendantPids(rootPid)]
}

function signalPids(pids: readonly number[], signal: KillSignal): void {
    for (const pid of pids) {
        try {
            process.kill(pid, signal)
        } catch {
            // The process already exited.
        }
    }
}

/**
 * On SIGINT/SIGTERM, kill only the process trees this script spawned, remove the
 * temp directory and exit with the conventional signal code (128 + signal number).
 */
async function cleanupTrackedResources(signal: 'SIGINT' | 'SIGTERM'): Promise<never> {
    if (signalCleanupRunning) process.exit(SIGNAL_EXIT_CODES[signal])
    signalCleanupRunning = true
    const treePids = [...activeChildren].flatMap(child => collectTreePids(child.pid))
    signalPids(treePids, signal)
    await Promise.all(
        [...activeChildren].map(child => Promise.race([child.exited, Bun.sleep(3_000)]))
    )
    signalPids(treePids, 'SIGKILL')
    await Promise.allSettled([...activeChildren].map(child => child.exited))
    if (activeTempDirectory !== null) {
        await rm(activeTempDirectory, { recursive: true, force: true }).catch(() => {})
    }
    process.exit(SIGNAL_EXIT_CODES[signal])
}

export interface StatsSummary {
    count: number
    min: number
    p50: number
    p95: number
    max: number
    mean: number
}

export interface EnvironmentInfo {
    bunVersion: string
    bunRuntimeVersion: string
    os: string
    osRelease: string
    platform: string
    arch: string
    cpuModel: string
    cpuCount: number
    loadAverage: number[]
    gitCommit: string
    gitBranch: string
    nice: number | null
    generatedAt: string
}

export interface WebInitialJavaScript {
    entryScreen: string
    files: string[]
    rawBytes: number
    gzipBytes: number
}

export interface ArtifactSizes {
    apiDistEntryBytes: number
    apiDistTotalBytes: number
    webDistTotalBytes: number
    webInitialJavaScript: WebInitialJavaScript
    docsDistTotalBytes: number | null
}

export interface StartupAndMemory {
    runs: number
    coldStartMilliseconds: { samples: number[]; median: number }
    idleRssMib: { samplesMib: number[]; medianMib: number }
    publicationJobPeakRssMib: { samplesMib: number[]; medianMib: number; medianIncreaseMib: number }
}

export interface MigrationBenchmark {
    migrationsFolder: string
    migrationCount: number
    runs: number
    inMemory: { samplesMilliseconds: number[]; summary: StatsSummary }
    onDisk: { samplesMilliseconds: number[]; summary: StatsSummary }
}

export interface LoadCell {
    path: string
    mode: 'sequential' | 'concurrent'
    requests: number
    concurrency: number
    wallMilliseconds: number
    requestsPerSecond: number
    latencyMilliseconds: StatsSummary
    samplesMilliseconds: number[]
    statusCodes: Record<string, number>
}

export interface HttpLoadBenchmark {
    serverCommand: string
    warmupRequests: number
    rssUnderLoadKib: { samples: number[]; max: number | null }
    rssAfterLoadKib: number | null
    peakRssKib: number | null
    cells: LoadCell[]
}

export type DockerImageMeasurement =
    | { status: 'measured'; image: string; sizeBytes: number }
    | { status: 'not-measured'; image: string; reason: string }

export interface MethodInfo {
    command: string
    footprintScript: string
    loadRequests: number
    loadConcurrency: number
    migrationRuns: number
    notes: string[]
}

export interface BaselineReport {
    schemaVersion: 1
    benchmark: string
    environment: EnvironmentInfo
    artifacts: ArtifactSizes
    startupAndMemory: StartupAndMemory
    migrations: MigrationBenchmark
    httpLoad: HttpLoadBenchmark
    docker: DockerImageMeasurement
    footprint: unknown
    method: MethodInfo
}

interface FootprintReport {
    method: { runtimeSamples: number }
    metrics: {
        webInitialJavaScript: WebInitialJavaScript
        coldStartToHealthy: { samplesMilliseconds: number[]; medianMilliseconds: number }
        idleResidentMemory: { samplesKib: number[]; medianKib: number }
        publicationJobPeakResidentMemory: {
            samplesKib: number[]
            medianKib: number
            medianIncreaseKib: number
        }
    }
}

export function round2(value: number): number {
    return Math.round(value * 100) / 100
}

export function median(values: readonly number[]): number {
    if (values.length === 0) throw new Error('median requires at least one sample')
    const sorted = values.toSorted((left, right) => left - right)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!
}

export function percentile(values: readonly number[], fraction: number): number {
    if (values.length === 0) throw new Error('percentile requires at least one sample')
    const sorted = values.toSorted((left, right) => left - right)
    const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1))
    return sorted[index]!
}

export function summarize(values: readonly number[]): StatsSummary {
    if (values.length === 0) throw new Error('summarize requires at least one sample')
    const sorted = values.toSorted((left, right) => left - right)
    const mean = values.reduce((total, value) => total + value, 0) / values.length
    return {
        count: values.length,
        min: round2(sorted[0]!),
        p50: round2(percentile(values, 0.5)),
        p95: round2(percentile(values, 0.95)),
        max: round2(sorted[sorted.length - 1]!),
        mean: round2(mean),
    }
}

export function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    const kib = bytes / 1024
    if (kib < 1024) return `${round2(kib)} KiB`
    return `${round2(kib / 1024)} MiB`
}

export function kibToMib(kib: number): number {
    return round2(kib / 1024)
}

function formatKib(kib: number | null): string {
    return kib === null ? 'n/a' : `${kibToMib(kib)} MiB`
}

function formatStatusCodes(statusCodes: Record<string, number>): string {
    return Object.entries(statusCodes)
        .map(([code, count]) => `${code} x ${count}`)
        .join(', ')
}

export function renderMarkdown(report: BaselineReport): string {
    const lines: string[] = []
    const env = report.environment
    const artifacts = report.artifacts
    const startup = report.startupAndMemory
    const migrations = report.migrations
    const load = report.httpLoad

    lines.push('# Postdot performance baseline')
    lines.push('')
    lines.push(`- Benchmark: \`${report.benchmark}\` (schema v${report.schemaVersion})`)
    lines.push(`- Generated at: ${env.generatedAt}`)
    lines.push(`- Command: \`${report.method.command}\``)
    lines.push('')

    lines.push('## Environment')
    lines.push('')
    lines.push('| Field | Value |')
    lines.push('| --- | --- |')
    lines.push(`| Bun version | ${env.bunVersion} (runtime ${env.bunRuntimeVersion}) |`)
    lines.push(`| OS | ${env.os} ${env.osRelease} |`)
    lines.push(`| Platform / arch | ${env.platform} / ${env.arch} |`)
    lines.push(`| CPU | ${env.cpuModel} (${env.cpuCount} cores) |`)
    lines.push(`| Load average (1/5/15 min) | ${env.loadAverage.join(', ')} |`)
    lines.push(`| Git commit | ${env.gitCommit} (branch ${env.gitBranch}) |`)
    if (env.nice !== null) lines.push(`| Nice level | ${env.nice} |`)
    lines.push('')

    lines.push('## Artifact sizes')
    lines.push('')
    lines.push('| Artifact | Size |')
    lines.push('| --- | --- |')
    lines.push(
        `| apps/api/dist/index.js (bundle entry) | ${formatBytes(artifacts.apiDistEntryBytes)} (${artifacts.apiDistEntryBytes} bytes) |`
    )
    lines.push(`| apps/api/dist (total) | ${formatBytes(artifacts.apiDistTotalBytes)} |`)
    lines.push(`| apps/web/dist (total) | ${formatBytes(artifacts.webDistTotalBytes)} |`)
    lines.push(
        `| apps/web/dist initial JS raw (${artifacts.webInitialJavaScript.entryScreen} entry graph, ${artifacts.webInitialJavaScript.files.length} files) | ${formatBytes(artifacts.webInitialJavaScript.rawBytes)} |`
    )
    lines.push(
        `| apps/web/dist initial JS gzip | ${formatBytes(artifacts.webInitialJavaScript.gzipBytes)} |`
    )
    lines.push(
        `| apps/docs/dist (total) | ${artifacts.docsDistTotalBytes === null ? 'not built' : formatBytes(artifacts.docsDistTotalBytes)} |`
    )
    lines.push('')

    lines.push(`## Startup and memory (median of ${startup.runs} runs)`)
    lines.push('')
    lines.push('| Metric | Value |')
    lines.push('| --- | --- |')
    lines.push(
        `| API cold start to /health | ${startup.coldStartMilliseconds.median} ms (samples: ${startup.coldStartMilliseconds.samples.join(', ')} ms) |`
    )
    lines.push(
        `| Idle RSS | ${startup.idleRssMib.medianMib} MiB (samples: ${startup.idleRssMib.samplesMib.join(', ')} MiB) |`
    )
    lines.push(
        `| Peak RSS during a publication job | ${startup.publicationJobPeakRssMib.medianMib} MiB (+${startup.publicationJobPeakRssMib.medianIncreaseMib} MiB vs before the job) |`
    )
    lines.push('')

    lines.push('## Database migrations')
    lines.push('')
    lines.push(
        `All ${migrations.migrationCount} migrations from \`${migrations.migrationsFolder}\` on a fresh SQLite database, ${migrations.runs} runs per target.`
    )
    lines.push('')
    lines.push('| Target | Min | Median (p50) | p95 | Max | Mean |')
    lines.push('| --- | --- | --- | --- | --- | --- |')
    lines.push(
        `| In-memory SQLite | ${migrations.inMemory.summary.min} ms | ${migrations.inMemory.summary.p50} ms | ${migrations.inMemory.summary.p95} ms | ${migrations.inMemory.summary.max} ms | ${migrations.inMemory.summary.mean} ms |`
    )
    lines.push(
        `| On-disk SQLite (temp file) | ${migrations.onDisk.summary.min} ms | ${migrations.onDisk.summary.p50} ms | ${migrations.onDisk.summary.p95} ms | ${migrations.onDisk.summary.max} ms | ${migrations.onDisk.summary.mean} ms |`
    )
    lines.push('')
    lines.push(`- In-memory samples (ms): ${migrations.inMemory.samplesMilliseconds.join(', ')}`)
    lines.push(`- On-disk samples (ms): ${migrations.onDisk.samplesMilliseconds.join(', ')}`)
    lines.push('')

    lines.push('## HTTP throughput and latency under load')
    lines.push('')
    lines.push(
        `Ephemeral API process started by this script (\`${load.serverCommand}\` on 127.0.0.1 with a throwaway SQLite database), ${load.warmupRequests} warmup requests, then ${report.method.loadRequests} requests per cell.`
    )
    lines.push('')
    lines.push(
        '| Endpoint | Mode | Requests | Concurrency | p50 | p95 | Mean | req/s | Status codes |'
    )
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const cell of load.cells) {
        lines.push(
            `| ${cell.path} | ${cell.mode} | ${cell.requests} | ${cell.concurrency} | ${cell.latencyMilliseconds.p50} ms | ${cell.latencyMilliseconds.p95} ms | ${cell.latencyMilliseconds.mean} ms | ${cell.requestsPerSecond} | ${formatStatusCodes(cell.statusCodes)} |`
        )
    }
    lines.push('')
    lines.push(
        `- RSS under load: max ${formatKib(load.rssUnderLoadKib.max)} across ${load.rssUnderLoadKib.samples.length} samples, after load ${formatKib(load.rssAfterLoadKib)}, peak VmHWM ${formatKib(load.peakRssKib)}.`
    )
    lines.push('')

    lines.push('## Docker image')
    lines.push('')
    if (report.docker.status === 'measured') {
        lines.push(
            `- \`${report.docker.image}\`: ${formatBytes(report.docker.sizeBytes)} (${report.docker.sizeBytes} bytes) from local \`docker image inspect\``
        )
    } else {
        lines.push(
            `- \`${report.docker.image}\`: not measured (${report.docker.reason}); pass \`--with-docker\` to build it`
        )
    }
    lines.push('')

    lines.push('## Method and reproduction')
    lines.push('')
    for (const note of report.method.notes) lines.push(`- ${note}`)
    lines.push(
        `- Footprint metrics come from \`${report.method.footprintScript}\`; its raw JSON report is embedded under \`footprint\` in the JSON file.`
    )
    lines.push(
        '- Reproduce: `bun run --cwd apps/api build && bun run --cwd apps/web build && nice -n 15 bun run scripts/benchmark-baseline.ts --out <name>.json` (writes `<name>.json` and `<name>.md`).'
    )
    lines.push('')
    return lines.join('\n')
}

function flagValue(args: string[], flag: string): string | undefined {
    const index = args.indexOf(flag)
    return index >= 0 ? args[index + 1] : undefined
}

function flagInt(args: string[], flag: string, fallback: number): number {
    const value = flagValue(args, flag)
    if (value === undefined) return fallback
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new Error(`${flag} expects a positive integer, got "${value}"`)
    }
    return parsed
}

function runText(command: string, args: string[], cwd: string): string | null {
    try {
        const result = Bun.spawnSync([command, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
        if (result.exitCode !== 0) return null
        return result.stdout.toString().trim()
    } catch {
        return null
    }
}

function currentNice(): number | null {
    try {
        const text = readFileSync('/proc/self/stat', 'utf8')
        // Fields after the comm column (in parentheses) start at field 3; nice is field 19.
        const fields = text.slice(text.lastIndexOf(')') + 2).split(' ')
        const nice = Number(fields[16])
        return Number.isFinite(nice) ? nice : null
    } catch {
        return null
    }
}

async function collectEnvironment(): Promise<EnvironmentInfo> {
    return {
        bunVersion: runText('bun', ['--version'], repoRoot) ?? Bun.version,
        bunRuntimeVersion: Bun.version,
        os: osType(),
        osRelease: release(),
        platform: process.platform,
        arch: process.arch,
        cpuModel: cpus()[0]?.model ?? 'unknown',
        cpuCount: cpus().length,
        loadAverage: loadavg().map(round2),
        gitCommit: runText('git', ['rev-parse', 'HEAD'], repoRoot) ?? 'unknown',
        gitBranch: runText('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot) ?? 'unknown',
        nice: currentNice(),
        generatedAt: new Date().toISOString(),
    }
}

async function pathExists(path: string): Promise<boolean> {
    try {
        await stat(path)
        return true
    } catch {
        return false
    }
}

async function directorySizeBytes(directory: string): Promise<number> {
    let total = 0
    for await (const entry of new Bun.Glob('**/*').scan(directory)) {
        const info = await stat(join(directory, entry))
        if (info.isFile()) total += info.size
    }
    return total
}

async function runMeasureFootprint(root: string): Promise<FootprintReport> {
    const child = trackChild(
        Bun.spawn(['bun', 'scripts/measure-footprint.ts'], {
            cwd: root,
            stdin: 'ignore',
            stdout: 'pipe',
            stderr: 'pipe',
        })
    )
    const finished = Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
    ]).then(([stdout, stderr, exitCode]) => ({ stdout, stderr, exitCode }))
    const outcome = await Promise.race([
        finished,
        Bun.sleep(FOOTPRINT_TIMEOUT_MILLISECONDS).then(() => null),
    ])
    if (outcome === null) {
        await stopChild(child)
        throw new Error(
            `scripts/measure-footprint.ts did not finish within ${FOOTPRINT_TIMEOUT_MILLISECONDS} ms; its subprocess was killed`
        )
    }
    if (outcome.exitCode !== 0) {
        throw new Error(
            `scripts/measure-footprint.ts failed with code ${outcome.exitCode}:\n${outcome.stderr.trim()}`
        )
    }
    return JSON.parse(outcome.stdout) as FootprintReport
}

async function measureArtifacts(root: string, footprint: FootprintReport): Promise<ArtifactSizes> {
    const apiEntryPath = join(root, 'apps/api/dist/index.js')
    if (!(await pathExists(apiEntryPath))) {
        throw new Error(
            'apps/api/dist/index.js is missing; build it first with `bun run --cwd apps/api build`'
        )
    }
    const webManifestPath = join(root, 'apps/web/dist/.vite/manifest.json')
    if (!(await pathExists(webManifestPath))) {
        throw new Error(
            'apps/web/dist is missing; build it first with `bun run --cwd apps/web build`'
        )
    }
    const docsDistPath = join(root, 'apps/docs/dist')
    return {
        apiDistEntryBytes: Bun.file(apiEntryPath).size,
        apiDistTotalBytes: await directorySizeBytes(join(root, 'apps/api/dist')),
        webDistTotalBytes: await directorySizeBytes(join(root, 'apps/web/dist')),
        webInitialJavaScript: footprint.metrics.webInitialJavaScript,
        docsDistTotalBytes: (await pathExists(docsDistPath))
            ? await directorySizeBytes(docsDistPath)
            : null,
    }
}

function deriveStartupAndMemory(footprint: FootprintReport): StartupAndMemory {
    return {
        runs: footprint.method.runtimeSamples,
        coldStartMilliseconds: {
            samples: footprint.metrics.coldStartToHealthy.samplesMilliseconds,
            median: footprint.metrics.coldStartToHealthy.medianMilliseconds,
        },
        idleRssMib: {
            samplesMib: footprint.metrics.idleResidentMemory.samplesKib.map(kibToMib),
            medianMib: kibToMib(footprint.metrics.idleResidentMemory.medianKib),
        },
        publicationJobPeakRssMib: {
            samplesMib: footprint.metrics.publicationJobPeakResidentMemory.samplesKib.map(kibToMib),
            medianMib: kibToMib(footprint.metrics.publicationJobPeakResidentMemory.medianKib),
            medianIncreaseMib: kibToMib(
                footprint.metrics.publicationJobPeakResidentMemory.medianIncreaseKib
            ),
        },
    }
}

async function measureMigrations(
    root: string,
    tempDir: string,
    runs: number
): Promise<MigrationBenchmark> {
    const { closeDatabase, createDatabase, runMigrations } = await import('../packages/db/src')
    const migrationsFolder = join(root, 'packages/db/migrations')
    const migrationNames: string[] = []
    for await (const name of new Bun.Glob('*.sql').scan(migrationsFolder)) {
        migrationNames.push(name)
    }

    const inMemorySamples: number[] = []
    const onDiskSamples: number[] = []
    for (let run = 0; run < runs; run += 1) {
        const memoryDatabase = createDatabase(':memory:')
        try {
            const start = performance.now()
            await runMigrations(memoryDatabase, migrationsFolder)
            inMemorySamples.push(performance.now() - start)
        } finally {
            closeDatabase(memoryDatabase)
        }

        const diskFile = join(tempDir, `migrations-disk-${run}.sqlite`)
        const diskDatabase = createDatabase(diskFile)
        try {
            const start = performance.now()
            await runMigrations(diskDatabase, migrationsFolder)
            onDiskSamples.push(performance.now() - start)
        } finally {
            closeDatabase(diskDatabase)
        }
        await rm(diskFile, { force: true })
        await rm(`${diskFile}-wal`, { force: true })
        await rm(`${diskFile}-shm`, { force: true })
    }

    return {
        migrationsFolder: relative(root, migrationsFolder),
        migrationCount: migrationNames.length,
        runs,
        inMemory: {
            samplesMilliseconds: inMemorySamples.map(round2),
            summary: summarize(inMemorySamples),
        },
        onDisk: {
            samplesMilliseconds: onDiskSamples.map(round2),
            summary: summarize(onDiskSamples),
        },
    }
}

async function findAvailablePort(): Promise<number> {
    const reservation = Bun.serve({
        port: 0,
        fetch: () => new Response(null, { status: 503 }),
    })
    const port = reservation.port
    await reservation.stop(true)
    if (port === undefined) throw new Error('Could not reserve an ephemeral port')
    return port
}

async function readProcStatusKib(
    processId: number,
    field: 'VmRSS' | 'VmHWM'
): Promise<number | null> {
    try {
        const status = await Bun.file(`/proc/${processId}/status`).text()
        const match = new RegExp(`^${field}:\\s+(\\d+)\\s+kB$`, 'm').exec(status)
        return match ? Number(match[1]) : null
    } catch {
        return null
    }
}

async function stopChild(child: TrackedProcess): Promise<void> {
    if (child.exitCode === null) {
        // Collect the tree while the child is alive; its grandchildren are reparented once it dies.
        const treePids = collectTreePids(child.pid)
        signalPids(treePids, 'SIGTERM')
        const finished = await Promise.race([
            child.exited.then(() => true),
            Bun.sleep(5_000).then(() => false),
        ])
        if (!finished) signalPids(treePids, 'SIGKILL')
    }
    await child.exited
}

async function startApiServer(
    root: string,
    tempDir: string
): Promise<{ child: PipeChild; baseURL: string }> {
    const port = await findAvailablePort()
    const baseURL = `http://127.0.0.1:${port}`
    const child = trackChild(
        Bun.spawn(['bun', 'apps/api/dist/index.js'], {
            cwd: root,
            stdin: 'ignore',
            env: {
                ...Bun.env,
                BETTER_AUTH_SECRET: 'postdot-baseline-secret-with-at-least-32-characters',
                BETTER_AUTH_URL: baseURL,
                POSTDOT_MEDIA_PUBLIC_URL_SECRET:
                    'postdot-baseline-media-public-url-secret-with-at-least-32-characters',
                POSTDOT_PUBLISHER_ENCRYPTION_KEY: '00'.repeat(32),
                POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'baseline-v1',
                DB_FILE_NAME: join(tempDir, 'load-api.sqlite'),
                POSTDOT_DATABASE_URL: undefined,
                POSTDOT_MEDIA_DIRECTORY: join(tempDir, 'load-media'),
                PORT: String(port),
            },
            stderr: 'pipe',
            stdout: 'ignore',
        })
    )
    return { child, baseURL }
}

async function waitForHealth(baseURL: string, child: PipeChild): Promise<void> {
    const stderrText = new Response(child.stderr).text()
    const deadline = performance.now() + HEALTH_TIMEOUT_MILLISECONDS
    while (performance.now() < deadline) {
        if (child.exitCode !== null) {
            const errors = (await stderrText).trim()
            throw new Error(`API exited with code ${child.exitCode} during startup.\n${errors}`)
        }
        try {
            const response = await fetch(`${baseURL}/health`, {
                signal: AbortSignal.timeout(Math.max(1, deadline - performance.now())),
            })
            if (response.ok) return
        } catch {
            // The server is still starting, or the bounded request timed out.
        }
        await Bun.sleep(10)
    }
    child.kill()
    const errors = (await stderrText).trim()
    throw new Error(
        `API did not become healthy within ${HEALTH_TIMEOUT_MILLISECONDS} ms.\n${errors}`
    )
}

async function runLoadCell(
    baseURL: string,
    path: string,
    mode: 'sequential' | 'concurrent',
    requests: number,
    concurrency: number
): Promise<LoadCell> {
    const latencies: number[] = []
    const statusCodes: Record<string, number> = {}
    let next = 0
    const startedAt = performance.now()

    async function worker(): Promise<void> {
        while (next < requests) {
            next += 1
            const requestStart = performance.now()
            try {
                const response = await fetch(`${baseURL}${path}`, {
                    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
                })
                await response.arrayBuffer()
                latencies.push(performance.now() - requestStart)
                const key = String(response.status)
                statusCodes[key] = (statusCodes[key] ?? 0) + 1
            } catch (error) {
                // A hung endpoint aborts at the per-request timeout; record it instead of hanging.
                latencies.push(performance.now() - requestStart)
                const key =
                    error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'error'
                statusCodes[key] = (statusCodes[key] ?? 0) + 1
            }
        }
    }

    const workers = Array.from({ length: Math.min(concurrency, requests) }, () => worker())
    await Promise.all(workers)
    const wallMilliseconds = performance.now() - startedAt
    return {
        path,
        mode,
        requests,
        concurrency,
        wallMilliseconds: round2(wallMilliseconds),
        requestsPerSecond: round2((requests / wallMilliseconds) * 1000),
        latencyMilliseconds: summarize(latencies),
        samplesMilliseconds: latencies.map(round2),
        statusCodes,
    }
}

async function measureHttpLoad(
    root: string,
    tempDir: string,
    requests: number,
    concurrency: number
): Promise<HttpLoadBenchmark> {
    const { child, baseURL } = await startApiServer(root, tempDir)
    try {
        await waitForHealth(baseURL, child)
        // Sample RSS only after startup so idle/startup memory does not pollute load numbers.
        const rssSamples: number[] = []
        let sampling = true
        const sampler = (async () => {
            while (sampling) {
                const rss = await readProcStatusKib(child.pid, 'VmRSS')
                if (rss !== null) rssSamples.push(rss)
                await Bun.sleep(25)
            }
        })()
        try {
            for (let warmup = 0; warmup < LOAD_WARMUP_REQUESTS; warmup += 1) {
                const response = await fetch(`${baseURL}/health`, {
                    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
                })
                await response.arrayBuffer()
            }
            const cells: LoadCell[] = []
            for (const path of ['/health', '/ready']) {
                cells.push(await runLoadCell(baseURL, path, 'sequential', requests, 1))
                cells.push(await runLoadCell(baseURL, path, 'concurrent', requests, concurrency))
            }
            return {
                serverCommand: 'bun apps/api/dist/index.js',
                warmupRequests: LOAD_WARMUP_REQUESTS,
                rssUnderLoadKib: {
                    samples: rssSamples,
                    max: rssSamples.length > 0 ? Math.max(...rssSamples) : null,
                },
                rssAfterLoadKib: await readProcStatusKib(child.pid, 'VmRSS'),
                peakRssKib: await readProcStatusKib(child.pid, 'VmHWM'),
                cells,
            }
        } finally {
            sampling = false
            await sampler
        }
    } finally {
        await stopChild(child)
    }
}

function inspectLocalDockerImage(image: string): number | null {
    try {
        const result = Bun.spawnSync(
            ['docker', 'image', 'inspect', image, '--format', '{{.Size}}'],
            { stdout: 'pipe', stderr: 'pipe' }
        )
        if (result.exitCode !== 0) return null
        const size = Number(result.stdout.toString().trim())
        return Number.isFinite(size) && size > 0 ? size : null
    } catch {
        return null
    }
}

async function measureDockerImage(
    image: string,
    withDocker: boolean,
    root: string
): Promise<DockerImageMeasurement> {
    const localSize = inspectLocalDockerImage(image)
    if (localSize !== null) return { status: 'measured', image, sizeBytes: localSize }
    if (!withDocker) return { status: 'not-measured', image, reason: 'no local image' }
    // Build to a dedicated tag so --with-docker never overwrites the inspected image.
    const build = trackChild(
        Bun.spawn(['docker', 'build', '-t', BENCHMARK_DOCKER_TAG, '.'], {
            cwd: root,
            stdin: 'ignore',
            stdout: 'inherit',
            stderr: 'inherit',
        })
    )
    const exitCode = await build.exited
    if (exitCode !== 0) {
        return {
            status: 'not-measured',
            image,
            reason: `docker build failed with code ${exitCode}`,
        }
    }
    const size = inspectLocalDockerImage(BENCHMARK_DOCKER_TAG)
    if (size === null) {
        return {
            status: 'not-measured',
            image,
            reason: `image ${BENCHMARK_DOCKER_TAG} missing after docker build`,
        }
    }
    return { status: 'measured', image: BENCHMARK_DOCKER_TAG, sizeBytes: size }
}

async function main(): Promise<void> {
    const args = process.argv.slice(2)
    const outPath = flagValue(args, '--out')
    const dockerImage = flagValue(args, '--docker-image') ?? DEFAULT_DOCKER_IMAGE
    const withDocker = args.includes('--with-docker')
    const jsonOnly = args.includes('--json')
    const loadRequests = flagInt(args, '--load-requests', LOAD_REQUESTS_DEFAULT)
    const loadConcurrency = flagInt(args, '--load-concurrency', LOAD_CONCURRENCY_DEFAULT)
    const migrationRuns = flagInt(args, '--migration-runs', MIGRATION_RUNS_DEFAULT)

    const onSigint = () => {
        void cleanupTrackedResources('SIGINT')
    }
    const onSigterm = () => {
        void cleanupTrackedResources('SIGTERM')
    }
    process.on('SIGINT', onSigint)
    process.on('SIGTERM', onSigterm)

    const tempDir = await mkdtemp(join(tmpdir(), 'postdot-baseline-'))
    activeTempDirectory = tempDir
    try {
        const environment = await collectEnvironment()
        const footprint = await runMeasureFootprint(repoRoot)
        const artifacts = await measureArtifacts(repoRoot, footprint)
        const startupAndMemory = deriveStartupAndMemory(footprint)
        const migrations = await measureMigrations(repoRoot, tempDir, migrationRuns)
        const httpLoad = await measureHttpLoad(repoRoot, tempDir, loadRequests, loadConcurrency)
        const docker = await measureDockerImage(dockerImage, withDocker, repoRoot)

        const report: BaselineReport = {
            schemaVersion: 1,
            benchmark: 'postdot-baseline',
            environment,
            artifacts,
            startupAndMemory,
            migrations,
            httpLoad,
            docker,
            footprint,
            method: {
                command: `bun run scripts/benchmark-baseline.ts${args.length > 0 ? ` ${args.join(' ')}` : ''}`,
                footprintScript: 'scripts/measure-footprint.ts',
                loadRequests,
                loadConcurrency,
                migrationRuns,
                notes: [
                    'Artifact sizes, cold start, idle RSS and publication job peak RSS are produced by invoking scripts/measure-footprint.ts (median of 5 API runs plus the publication job fixture).',
                    `HTTP load runs against an ephemeral API process started by this script on an ephemeral port with a throwaway SQLite database; the process is stopped in a finally block and no other process is touched. Warmup: ${LOAD_WARMUP_REQUESTS} requests; then ${loadRequests} sequential and ${loadRequests} concurrent (${loadConcurrency} at a time) requests per endpoint.`,
                    `Migration timing calls runMigrations from @postdot/db on fresh SQLite databases, ${migrationRuns} runs per target.`,
                    'Docker image size is read from the local Docker daemon with docker image inspect; no image is built unless --with-docker is passed, and a build then uses the dedicated tag postdot:baseline-bench.',
                    `Every fetch carries an AbortSignal.timeout (per request ${REQUEST_TIMEOUT_MILLISECONDS} ms; health polling bounded by the ${HEALTH_TIMEOUT_MILLISECONDS} ms deadline), scripts/measure-footprint.ts runs under a ${FOOTPRINT_TIMEOUT_MILLISECONDS} ms timeout, and SIGINT/SIGTERM kill only spawned children, remove the temp directory and exit with the signal code.`,
                ],
            },
        }

        const json = JSON.stringify(report, null, 2)
        const markdown = renderMarkdown(report)
        if (outPath !== undefined) {
            const jsonPath = resolve(outPath.endsWith('.json') ? outPath : `${outPath}.json`)
            const markdownPath = jsonPath.replace(/\.json$/, '.md')
            await mkdir(dirname(jsonPath), { recursive: true })
            await Bun.write(jsonPath, json)
            await Bun.write(markdownPath, markdown)
        }
        process.stdout.write(jsonOnly ? `${json}\n` : `${markdown}\n`)
    } finally {
        activeTempDirectory = null
        process.off('SIGINT', onSigint)
        process.off('SIGTERM', onSigterm)
        await rm(tempDir, { recursive: true, force: true })
    }
}

if (import.meta.main) {
    await main()
}
