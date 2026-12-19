import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAnalyticsInsightsStore } from '../packages/db/src/analytics-insights-store'
import { createBestTimeStore } from '../packages/db/src/best-time-store'
import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
    type DatabaseHandle,
} from '../packages/db/src/client'
import { runMigrations } from '../packages/db/src/migrations'
import { analyzePostgresTables } from '../packages/db/src/postgres-analyze'
import { seedScaleDatabase, SCALE_PROJECT_ID, SCALE_SUBJECT_ID } from './perf-scale-seed'

/**
 * Times the four reads the Performance dashboard adds, on the release scale seed.
 *
 * Two warmups are discarded, then twenty calls are recorded whole: the table reports the
 * median and the p95 of those twenty, not a best run. The budget is 50 ms per read on a
 * desktop with the machine otherwise idle.
 *
 * usage: perf-analytics-insights.ts [--sqlite <path> | --postgres-url <url>] [--posts N]
 */

interface CaseResult {
    readonly name: string
    readonly runsMs: readonly number[]
    readonly medianMs: number
    readonly p95Ms: number
    readonly minMs: number
    readonly maxMs: number
    readonly rows: number
}

const warmups = 2
const samples = 20

function flagValue(args: readonly string[], flag: string): string | undefined {
    const index = args.indexOf(flag)
    return index === -1 ? undefined : args[index + 1]
}

function stats(name: string, runs: number[], rows: number): CaseResult {
    const sorted = [...runs].sort((left, right) => left - right)
    const at = (fraction: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!
    return {
        name,
        runsMs: runs.map(value => Math.round(value * 100) / 100),
        medianMs: Math.round(at(0.5) * 100) / 100,
        p95Ms: Math.round(at(0.95) * 100) / 100,
        minMs: Math.round(sorted[0]! * 100) / 100,
        maxMs: Math.round(sorted[sorted.length - 1]! * 100) / 100,
        rows,
    }
}

async function timeRead<T>(
    name: string,
    read: () => Promise<T>,
    count: (value: T) => number
): Promise<CaseResult> {
    let rows = 0
    for (let index = 0; index < warmups; index++) rows = count(await read())
    const runs: number[] = []
    for (let index = 0; index < samples; index++) {
        const started = performance.now()
        const value = await read()
        runs.push(performance.now() - started)
        rows = count(value)
    }
    return stats(name, runs, rows)
}

export async function measureAnalyticsReads(
    database: DatabaseHandle
): Promise<readonly CaseResult[]> {
    const insights = createAnalyticsInsightsStore(database)
    const bestTime = createBestTimeStore(database)
    const now = Date.now()
    const from = now - 30 * 86_400_000

    // The channel with the most collected readings exercises the scoring path; a channel
    // with two posts would only measure the insufficient branch.
    const channels = await database.sql
        .statement<{ readonly id: string }, [string]>(
            `select publications.channel_id as id
             from provider_analytics_observations as observations
             inner join publications
                 on publications.project_id = observations.project_id
                and publications.id = observations.postdot_entity_id
             where publications.project_id = ?1
             group by publications.channel_id
             order by count(*) desc
             limit 1`
        )
        .get(SCALE_PROJECT_ID)
    const channelId = channels?.id ?? 'missing-channel'

    const results: CaseResult[] = []
    results.push(
        await timeRead(
            'listTopPublications (30 days)',
            async () =>
                await insights.listTopPublications({
                    projectId: SCALE_PROJECT_ID,
                    subjectId: SCALE_SUBJECT_ID,
                    from,
                    to: now,
                    limit: 50,
                }),
            value => value?.publications.length ?? 0
        )
    )
    results.push(
        await timeRead(
            'getChannelBestTimeMatrix (180 days)',
            async () =>
                await bestTime.getChannelBestTimeMatrix({
                    projectId: SCALE_PROJECT_ID,
                    channelId,
                    subjectId: SCALE_SUBJECT_ID,
                }),
            value => value?.matrix.cells.length ?? 0
        )
    )
    results.push(
        await timeRead(
            'getWorkspaceAnalytics (30 days)',
            async () =>
                await insights.getWorkspaceAnalytics({
                    workspaceId: 'scale-workspace',
                    from,
                    to: now,
                    projectIds: [SCALE_PROJECT_ID],
                }),
            value => value.projects.length
        )
    )
    results.push(
        await timeRead(
            'listCollectionCandidates (31 days)',
            async () =>
                await insights.listCollectionCandidates({ from: now - 31 * 86_400_000, to: now }),
            value => value.length
        )
    )
    return results
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const sqlitePath = flagValue(args, '--sqlite')
    const postgresUrl = flagValue(args, '--postgres-url')
    const posts = Number(flagValue(args, '--posts') ?? 5000)
    const opened =
        postgresUrl !== undefined
            ? { kind: 'postgres' as const, database: createPostgresDatabase(postgresUrl) }
            : {
                  kind: 'sqlite' as const,
                  database: createDatabase(
                      sqlitePath ??
                          join(
                              mkdtempSync(join(tmpdir(), 'postdot-perf-analytics-')),
                              'perf.sqlite'
                          )
                  ),
              }
    const database: DatabaseHandle = opened.database
    try {
        const seedStarted = performance.now()
        await runMigrations(database)
        const seeded = await seedScaleDatabase(database, { posts })
        // The server schedules this after migrating and before serving; without it a
        // freshly bulk-loaded PostgreSQL has no statistics and the reads plan as table scans.
        await analyzePostgresTables(database, [
            'publications',
            'provider_analytics_observations',
            'project_channel_attachments',
        ])
        const seedMs = Math.round(performance.now() - seedStarted)
        const results = await measureAnalyticsReads(database)
        console.log(
            JSON.stringify(
                {
                    engine: database.sql.dialect,
                    seedMs,
                    seeded,
                    samples,
                    warmups,
                    budgetMs: 50,
                    results,
                    overBudget: results
                        .filter(result => result.p95Ms > 50)
                        .map(result => result.name),
                },
                null,
                2
            )
        )
    } finally {
        if (opened.kind === 'sqlite') closeDatabase(opened.database)
        else await closePostgresDatabase(opened.database)
    }
}
