import { createAnalyticsStore } from '../packages/db/src/analytics-store'
import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
    type DatabaseHandle,
} from '../packages/db/src/client'
import { createManualStore } from '../packages/db/src/manual-store'
import { createProjectInboxStore } from '../packages/db/src/project-inbox-store'
import type { SqlDatabase, SqlParams, SqlStatement, SqlValue } from '../packages/db/src/sql/port'
import { createTaxonomyStore } from '../packages/db/src/taxonomy-store'
import { PERF_NOW, PERF_PROJECT_ID, PERF_SUBJECT_ID, PERF_YEAR_MS } from './perf-seed'

/**
 * EXPLAINs the stores' real prepared statements for the slowest calls
 * perf-measure.ts measures. A recording wrapper around the database handle
 * captures the exact statement text and parameters each store call executes;
 * every distinct statement is then EXPLAINed with those parameters on the
 * same database. PostgreSQL runs EXPLAIN (ANALYZE, BUFFERS); SQLite runs
 * EXPLAIN QUERY PLAN.
 */

interface RecordedStatement {
    readonly text: string
    readonly params: readonly SqlValue[]
}

function recordingDatabase(
    database: DatabaseHandle,
    recorded: RecordedStatement[]
): DatabaseHandle {
    const sql = database.sql
    const recording: SqlDatabase = {
        dialect: sql.dialect,
        statement<Row, Params extends SqlParams>(text: string): SqlStatement<Row, Params> {
            const inner = sql.statement<Row, Params>(text)
            const capture = (params: Params) => recorded.push({ text, params: [...params] })
            return {
                get: (...params: Params) => {
                    capture(params)
                    return inner.get(...params)
                },
                all: (...params: Params) => {
                    capture(params)
                    return inner.all(...params)
                },
                run: (...params: Params) => {
                    capture(params)
                    return inner.run(...params)
                },
                values: (...params: Params) => {
                    capture(params)
                    return inner.values(...params)
                },
                iterate: (...params: Params) => {
                    capture(params)
                    return inner.iterate(...params)
                },
            }
        },
        exec: text => sql.exec(text),
        transaction: (operation, mode) => sql.transaction(operation, mode),
        inTransaction: () => sql.inTransaction(),
        transactionScope: () => sql.transactionScope(),
        afterCommit: (callback, scope) => sql.afterCommit(callback, scope),
        exclusive: (key, operation) => sql.exclusive(key, operation),
    }
    return { sql: recording }
}

interface ExplainSeed {
    readonly tagIds: readonly string[]
    readonly monthRange: { readonly from: number; readonly to: number }
}

function buildCases(
    database: DatabaseHandle,
    seed: ExplainSeed
): readonly { readonly name: string; readonly run: () => Promise<unknown> }[] {
    const manual = createManualStore(database, { now: () => PERF_NOW })
    const analytics = createAnalyticsStore(database, { now: () => PERF_NOW })
    const inbox = createProjectInboxStore(database)
    const taxonomy = createTaxonomyStore(database)
    const page = (options: Parameters<typeof manual.listPublicationSummaryPage>[2]) => async () =>
        manual.listPublicationSummaryPage(PERF_PROJECT_ID, PERF_SUBJECT_ID, options)
    return [
        { name: 'queue.all.first-page', run: page({ limit: 100, sort: 'queue' }) },
        { name: 'queue.sort.created_asc', run: page({ limit: 100, sort: 'created_asc' }) },
        { name: 'queue.sort.scheduled_desc', run: page({ limit: 100, sort: 'scheduled_desc' }) },
        {
            name: 'queue.tags',
            run: page({
                limit: 100,
                sort: 'queue',
                filter: { tagIds: [seed.tagIds[0]!, seed.tagIds[1]!] },
            }),
        },
        {
            name: 'calendar.month.first-page',
            run: page({
                limit: 100,
                sort: 'queue',
                from: seed.monthRange.from,
                to: seed.monthRange.to,
            }),
        },
        {
            name: 'tags.list',
            run: async () =>
                taxonomy.listProjectTags({
                    projectId: PERF_PROJECT_ID,
                    subjectId: PERF_SUBJECT_ID,
                }),
        },
        {
            name: 'performance.365d',
            run: async () =>
                analytics.getProjectAnalytics({
                    projectId: PERF_PROJECT_ID,
                    subjectId: PERF_SUBJECT_ID,
                    from: PERF_NOW - PERF_YEAR_MS,
                    to: PERF_NOW,
                }),
        },
        {
            name: 'inbox.unreplied',
            run: async () =>
                inbox.list({
                    projectId: PERF_PROJECT_ID,
                    subjectId: PERF_SUBJECT_ID,
                    limit: 50,
                    status: 'unreplied',
                }),
        },
    ]
}

function flagValue(args: readonly string[], name: string): string | undefined {
    const index = args.indexOf(name)
    return index === -1 ? undefined : args[index + 1]
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const sqlitePath = flagValue(args, '--sqlite')
    const postgresUrl = flagValue(args, '--postgres-url')
    if ((sqlitePath === undefined) === (postgresUrl === undefined)) {
        throw new Error('usage: perf-explain.ts (--sqlite <path> | --postgres-url <url>)')
    }
    const opened =
        sqlitePath !== undefined
            ? { kind: 'sqlite' as const, database: createDatabase(sqlitePath) }
            : { kind: 'postgres' as const, database: createPostgresDatabase(postgresUrl!) }
    const database: DatabaseHandle = opened.database
    try {
        const probe = await database.sql
            .statement<{ readonly count: number }, [string]>(
                'select count(*) as count from posts where project_id = ?1'
            )
            .get(PERF_PROJECT_ID)
        if ((probe?.count ?? 0) === 0)
            throw new Error('database is not seeded; run perf-seed.ts first')
        const tags = await database.sql
            .statement<{ readonly id: string }, [string]>(
                'select id from project_tags where project_id = ?1 order by normalized_name, id limit 2'
            )
            .all(PERF_PROJECT_ID)
        if (tags.length < 2) throw new Error('seeded shape incomplete; run perf-seed.ts first')
        const monthStart = Date.UTC(2026, 10, 1)
        const recorded: RecordedStatement[] = []
        const cases = buildCases(recordingDatabase(database, recorded), {
            tagIds: tags.map(row => row.id),
            monthRange: { from: monthStart, to: monthStart + 30 * 86_400_000 },
        })
        const dialect = database.sql.dialect
        for (const testCase of cases) {
            recorded.length = 0
            await testCase.run()
            const distinct = new Map<string, RecordedStatement>()
            for (const statement of recorded) {
                if (!distinct.has(statement.text)) distinct.set(statement.text, statement)
            }
            console.log(`\n=== ${testCase.name} [${dialect}] ===`)
            for (const statement of distinct.values()) {
                const prefix =
                    dialect === 'postgres' ? 'explain (analyze, buffers) ' : 'explain query plan '
                const rows = await database.sql
                    .statement<Record<string, unknown>>(prefix + statement.text)
                    .all(...statement.params)
                console.log(`\n--- ${statement.text.trim().split('\n')[0]!.trim()} ---`)
                for (const row of rows) {
                    const value =
                        dialect === 'postgres'
                            ? (row['QUERY PLAN'] ?? Object.values(row)[0])
                            : (row.detail ?? Object.values(row).at(-1))
                    console.log(typeof value === 'string' ? value : JSON.stringify(value))
                }
            }
        }
    } finally {
        if (opened.kind === 'sqlite') closeDatabase(opened.database)
        else await closePostgresDatabase(opened.database)
    }
}
