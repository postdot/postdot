import { describe, expect, test } from 'bun:test'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'

import {
    buildPostgresCiTasks,
    discoverTestFiles,
    parseArguments,
    parseBunTestCounts,
    partitionTestFiles,
} from './run-postgres-ci'

const root = resolve(import.meta.dir, '..')

describe('PostgreSQL CI runner planning', () => {
    test('partitions test files deterministically with complete non-overlapping coverage', () => {
        const files = [
            { path: 'src/a.test.ts', size: 100 },
            { path: 'src/b.test.ts', size: 500 },
            { path: 'src/c.test.ts', size: 300 },
            { path: 'src/d.test.ts', size: 200 },
            { path: 'src/e.test.ts', size: 50 },
        ]
        const shards = partitionTestFiles(files, 3)
        expect(shards).toHaveLength(3)
        const flattened = shards.flat().sort()
        expect(flattened).toEqual(files.map(file => file.path).sort())
        // Re-running produces the exact same shard assignment.
        expect(partitionTestFiles(files, 3)).toEqual(shards)
        // Never creates empty shards when shardCount exceeds file count.
        expect(partitionTestFiles(files.slice(0, 2), 5)).toHaveLength(2)
    })

    test('full scope covers every packages/db and apps/api test file plus all companion suites', () => {
        const tasks = buildPostgresCiTasks(root, 'full')
        const dbFiles = discoverTestFiles(resolve(root, 'packages/db')).map(file => file.path)
        const apiFiles = discoverTestFiles(resolve(root, 'apps/api')).map(file => file.path)

        const scheduledDb = tasks
            .filter(task => task.cwd === 'packages/db')
            .flatMap(task => task.command.filter(part => part.includes('.test.')))
            .sort()
        const scheduledApi = tasks
            .filter(task => task.cwd === 'apps/api')
            .flatMap(task => task.command.filter(part => part.includes('.test.')))
            .sort()

        expect(scheduledDb).toEqual(dbFiles)
        expect(scheduledApi).toEqual(apiFiles)
        expect(tasks.map(task => task.name)).toEqual(
            expect.arrayContaining([
                'packages/auth',
                'apps/web',
                'packages/client',
                'scripts/release-pins.test.ts',
                'scripts/postgres-profile.test.ts',
                'scripts/multi-instance.test.ts',
                'scripts/profile-transfer.test.ts',
            ])
        )
    })

    test('leaves one core to the PostgreSQL server when choosing the default concurrency', () => {
        expect(parseArguments([]).concurrency).toBe(
            Math.min(4, Math.max(1, availableParallelism() - 1))
        )
    })

    test('web scope selects only apps/web and packages/client', () => {
        const tasks = buildPostgresCiTasks(root, 'web')
        expect(tasks.map(task => task.name)).toEqual(['apps/web', 'packages/client'])
    })

    test('parses Bun test summary counts and CLI flags', () => {
        expect(
            parseBunTestCounts(' 516 pass\n 4 skip\n 0 fail\nRan 520 tests across 75 files.')
        ).toEqual({ pass: 516, skip: 4, fail: 0 })
        expect(parseArguments(['--start-postgres', '--scope=web', '--concurrency', '2'])).toEqual({
            scope: 'web',
            concurrency: 2,
            startPostgres: true,
        })
        expect(() => parseArguments(['--scope=unknown'])).toThrow('Invalid --scope')
        expect(() => parseArguments(['--concurrency=0'])).toThrow('positive integer')
    })
})
