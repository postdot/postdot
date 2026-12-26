/**
 * Runs the PostgreSQL CI test suite across independent packages and balanced
 * file shards against a shared PostgreSQL 18 server.
 *
 * Every test still gets its own disposable PostgreSQL database cloned from the
 * migrated template (`packages/db/src/testing.ts`), so running packages and
 * shards concurrently preserves full test isolation while leaving one core to
 * the server on the same runner.
 */

import { spawn } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, relative, resolve } from 'node:path'

import { ensureMigratedPostgresTemplate } from '../packages/db/src/sql/postgres-test-admin'
import { startPostgres, type DisposablePostgresServer } from './postgres-test-server'

export type PostgresCiScope = 'full' | 'web'

export interface TestFileEntry {
    readonly path: string
    readonly size: number
}

export interface PostgresCiTask {
    readonly name: string
    readonly cwd: string
    readonly command: readonly string[]
}

export interface PostgresCiTaskResult {
    readonly task: PostgresCiTask
    readonly exitCode: number
    readonly durationMs: number
    readonly output: string
    readonly pass: number
    readonly skip: number
    readonly fail: number
}

const TEST_FILE_PATTERN = /(?:^|[._])(?:test|spec)\.(?:ts|tsx|js|jsx)$/
const IGNORED_DIRS = new Set(['node_modules', 'dist', '.turbo'])

export function discoverTestFiles(directory: string): TestFileEntry[] {
    const entries: TestFileEntry[] = []
    function walk(current: string) {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            if (IGNORED_DIRS.has(entry.name)) continue
            const full = join(current, entry.name)
            if (entry.isDirectory()) {
                walk(full)
            } else if (TEST_FILE_PATTERN.test(entry.name)) {
                entries.push({
                    path: relative(directory, full).replaceAll('\\', '/'),
                    size: statSync(full).size,
                })
            }
        }
    }
    walk(directory)
    return entries.sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * Deterministically partitions test files into balanced shards using longest-
 * processing-time (LPT) greedy bin packing by file byte size. Every input file
 * appears in exactly one non-empty shard.
 */
export function partitionTestFiles(
    files: readonly TestFileEntry[],
    shardCount: number
): string[][] {
    if (files.length === 0) return []
    const count = Math.max(1, Math.min(shardCount, files.length))
    const ordered = [...files].sort((a, b) => b.size - a.size || a.path.localeCompare(b.path))
    const buckets: { totalSize: number; files: string[] }[] = Array.from({ length: count }, () => ({
        totalSize: 0,
        files: [],
    }))
    for (const file of ordered) {
        let target = buckets[0]!
        for (let i = 1; i < buckets.length; i += 1) {
            if (buckets[i]!.totalSize < target.totalSize) target = buckets[i]!
        }
        target.files.push(file.path)
        target.totalSize += file.size
    }
    return buckets
        .map(bucket => bucket.files.sort((a, b) => a.localeCompare(b)))
        .filter(bucket => bucket.length > 0)
}

/** The limit of the packages' own `test` scripts: Bun's 5 s is short for a loaded runner. */
const bunTest = ['bun', 'test', '--timeout', '30000'] as const

export function buildPostgresCiTasks(
    root: string,
    scope: PostgresCiScope,
    options: { readonly dbShards?: number; readonly apiShards?: number } = {}
): PostgresCiTask[] {
    if (scope === 'web') {
        return [
            { name: 'apps/web', cwd: 'apps/web', command: ['bun', 'run', 'test'] },
            { name: 'packages/client', cwd: 'packages/client', command: [...bunTest] },
        ]
    }
    const dbShards = partitionTestFiles(
        discoverTestFiles(join(root, 'packages/db')),
        options.dbShards ?? 3
    )
    const apiShards = partitionTestFiles(
        discoverTestFiles(join(root, 'apps/api')),
        options.apiShards ?? 4
    )
    // Order longest suites first so parallel workers pack evenly without tail stragglers.
    return [
        ...apiShards.map((files, index) => ({
            name: `apps/api (${index + 1}/${apiShards.length}, ${files.length} files)`,
            cwd: 'apps/api',
            command: [...bunTest, ...files],
        })),
        ...dbShards.map((files, index) => ({
            name: `packages/db (${index + 1}/${dbShards.length}, ${files.length} files)`,
            cwd: 'packages/db',
            command: [...bunTest, ...files],
        })),
        {
            name: 'scripts/multi-instance.test.ts',
            cwd: '.',
            command: [...bunTest, 'scripts/multi-instance.test.ts'],
        },
        {
            name: 'scripts/profile-transfer.test.ts',
            cwd: '.',
            command: [...bunTest, 'scripts/profile-transfer.test.ts'],
        },
        { name: 'apps/web', cwd: 'apps/web', command: ['bun', 'run', 'test'] },
        { name: 'packages/auth', cwd: 'packages/auth', command: [...bunTest] },
        { name: 'packages/client', cwd: 'packages/client', command: [...bunTest] },
        {
            name: 'scripts/postgres-profile.test.ts',
            cwd: '.',
            command: [...bunTest, 'scripts/postgres-profile.test.ts'],
        },
        {
            name: 'scripts/release-pins.test.ts',
            cwd: '.',
            command: [...bunTest, 'scripts/release-pins.test.ts'],
        },
    ]
}

export function parseBunTestCounts(output: string): {
    readonly pass: number
    readonly skip: number
    readonly fail: number
} {
    let pass = 0
    let skip = 0
    let fail = 0
    for (const line of output.split('\n')) {
        const trimmed = line.trim()
        const passMatch = /^(\d+)\s+pass$/.exec(trimmed)
        if (passMatch) pass += Number(passMatch[1])
        const skipMatch = /^(\d+)\s+skip$/.exec(trimmed)
        if (skipMatch) skip += Number(skipMatch[1])
        const failMatch = /^(\d+)\s+fail$/.exec(trimmed)
        if (failMatch) fail += Number(failMatch[1])
    }
    return { pass, skip, fail }
}

function runTask(
    task: PostgresCiTask,
    root: string,
    env: NodeJS.ProcessEnv
): Promise<PostgresCiTaskResult> {
    return new Promise((resolveTask, rejectTask) => {
        const startedAt = performance.now()
        const child = spawn(task.command[0]!, task.command.slice(1), {
            cwd: join(root, task.cwd),
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        const chunks: Buffer[] = []
        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
        child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk))
        child.on('error', rejectTask)
        child.on('close', code => {
            const output = Buffer.concat(chunks).toString('utf8')
            const counts = parseBunTestCounts(output)
            resolveTask({
                task,
                exitCode: code ?? 1,
                durationMs: performance.now() - startedAt,
                output,
                ...counts,
            })
        })
    })
}

export interface CliOptions {
    readonly scope: PostgresCiScope
    readonly concurrency: number
    readonly startPostgres: boolean
}

export function parseArguments(argv: readonly string[]): CliOptions {
    let scope: PostgresCiScope = 'full'
    // The PostgreSQL server, its template clones and the test tasks share one
    // runner. Giving the tasks every core leaves the database nothing, and the
    // heaviest tests crossed the five second budget: local account recovery
    // took 895 ms in the SQLite job and over 5.2 s here. One core stays free
    // for the server.
    let concurrency = Math.min(4, Math.max(1, availableParallelism() - 1))
    let shouldStartPostgres = false
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]!
        if (argument === '--start-postgres') {
            shouldStartPostgres = true
        } else if (argument.startsWith('--scope=')) {
            const value = argument.slice('--scope='.length)
            if (value !== 'full' && value !== 'web') {
                throw new Error(`Invalid --scope value: ${value}`)
            }
            scope = value
        } else if (argument === '--scope') {
            const value = argv[++index]
            if (value !== 'full' && value !== 'web') {
                throw new Error(`Invalid --scope value: ${value ?? ''}`)
            }
            scope = value
        } else if (argument.startsWith('--concurrency=')) {
            concurrency = parsePositiveInteger(argument.slice('--concurrency='.length))
        } else if (argument === '--concurrency') {
            concurrency = parsePositiveInteger(argv[++index] ?? '')
        } else {
            throw new Error(`Unknown argument: ${argument}`)
        }
    }
    return { scope, concurrency, startPostgres: shouldStartPostgres }
}

function parsePositiveInteger(raw: string): number {
    const parsed = Number(raw)
    if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Expected a positive integer, got: ${raw}`)
    }
    return parsed
}

async function main(): Promise<void> {
    const root = resolve(import.meta.dir, '..')
    const options = parseArguments(Bun.argv.slice(2))
    let server: DisposablePostgresServer | undefined
    const cleanup = () => {
        server?.stop()
    }
    process.on('SIGINT', () => {
        cleanup()
        process.exit(130)
    })
    process.on('SIGTERM', () => {
        cleanup()
        process.exit(143)
    })

    const suiteStartedAt = performance.now()
    try {
        let postgresUrl = process.env.POSTDOT_TEST_POSTGRES_URL
        if (options.startPostgres) {
            const pgStartedAt = performance.now()
            server = startPostgres('postdot-ci-pg')
            postgresUrl = server.url
            console.log(
                `Started disposable PostgreSQL 18 (${server.containerName}) in ${((performance.now() - pgStartedAt) / 1000).toFixed(1)}s`
            )
        }
        if (postgresUrl === undefined) {
            throw new Error(
                'Set POSTDOT_TEST_POSTGRES_URL or pass --start-postgres to start a disposable server'
            )
        }

        const templateStartedAt = performance.now()
        const template = await ensureMigratedPostgresTemplate(postgresUrl)
        console.log(
            `Prepared migrated template ${template.templateName} (strategy=${template.cloneStrategy}) in ${((performance.now() - templateStartedAt) / 1000).toFixed(2)}s`
        )

        const env: NodeJS.ProcessEnv = {
            ...process.env,
            POSTDOT_TEST_ENGINE: 'postgres',
            POSTDOT_TEST_POSTGRES_URL: postgresUrl,
        }
        const tasks = buildPostgresCiTasks(root, options.scope)
        console.log(
            `Running ${tasks.length} PostgreSQL test tasks (scope=${options.scope}, concurrency=${options.concurrency})`
        )

        const queue = [...tasks]
        const results: PostgresCiTaskResult[] = []
        const workerCount = Math.min(options.concurrency, tasks.length)
        await Promise.all(
            Array.from({ length: workerCount }, async () => {
                while (queue.length > 0) {
                    const task = queue.shift()!
                    const result = await runTask(task, root, env)
                    results.push(result)
                    const status = result.exitCode === 0 ? 'pass' : 'FAIL'
                    console.log(
                        `[${status} ${(result.durationMs / 1000).toFixed(2)}s] ${task.name}: ${result.pass} pass, ${result.skip} skip, ${result.fail} fail`
                    )
                }
            })
        )

        const failures = results.filter(result => result.exitCode !== 0)
        for (const failed of failures) {
            console.error(`\n=== FAILED: ${failed.task.name} (exit ${failed.exitCode}) ===`)
            console.error(failed.output)
        }

        const totalPass = results.reduce((sum, result) => sum + result.pass, 0)
        const totalSkip = results.reduce((sum, result) => sum + result.skip, 0)
        const totalFail = results.reduce((sum, result) => sum + result.fail, 0)
        const wallSeconds = ((performance.now() - suiteStartedAt) / 1000).toFixed(2)
        console.log(
            `\nPostgreSQL suite summary (${wallSeconds}s): ${totalPass} pass, ${totalSkip} skip, ${totalFail} fail across ${results.length} tasks`
        )
        if (failures.length > 0) {
            process.exitCode = 1
        }
    } finally {
        cleanup()
    }
}

if (import.meta.main) {
    await main()
}
