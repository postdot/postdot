import type { UsagePulse } from '../../../packages/core/src/usage-telemetry.ts'

/** Raw pulses are deleted by the daily cron once they are older than this (SPEC-024). */
export const rawRetentionMs = 400 * 24 * 60 * 60 * 1000

/** Groups smaller than this stay out of the stats read: no count, no tallies. */
export const smallCellThreshold = 5

/** Weeks returned when /stats is asked for no week in particular. */
export const statsWeekLimit = 12

interface PulseRow {
    readonly week: string
    readonly version_family: string
    readonly os: string
    readonly database_kind: string
    readonly deployment_kind: string
    readonly feature_email: number
    readonly feature_sso: number
    readonly feature_assistant: number
    readonly labs_enabled: string
    readonly count_projects: string
    readonly count_members: string
    readonly count_publications_per_week: string
    readonly count_platform_kinds: string
}

export interface StatsGroup {
    readonly versionFamily: string
    readonly os: string
    readonly databaseKind: string
    readonly deploymentKind: string
    readonly installations: number | null
    readonly suppressed: boolean
    readonly features?: Readonly<Record<string, number>>
    readonly labsEnabled?: Readonly<Record<string, number>>
    readonly counts?: {
        readonly projects: Readonly<Record<string, number>>
        readonly members: Readonly<Record<string, number>>
        readonly publicationsPerWeek: Readonly<Record<string, number>>
        readonly platformKinds: Readonly<Record<string, number>>
    }
}

export interface WeekStats {
    readonly week: string
    readonly groups: readonly StatsGroup[]
}

/**
 * Stores one validated pulse. A retry of the same pulse (same nonce and
 * week) changes nothing and answers as a duplicate. Only the validated
 * bucketed fields reach this function: the caller never passes a client
 * address, user agent or header, so none can reach storage.
 */
export async function recordPulse(
    db: D1Database,
    pulse: UsagePulse,
    receivedAt: number
): Promise<boolean> {
    const result = await db
        .prepare(
            `INSERT INTO pulses (
                week, nonce, received_at, version_family, os, database_kind,
                deployment_kind, feature_email, feature_sso, feature_assistant,
                labs_enabled, count_projects, count_members,
                count_publications_per_week, count_platform_kinds
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (nonce, week) DO NOTHING`
        )
        .bind(
            pulse.week,
            pulse.nonce,
            receivedAt,
            pulse.versionFamily,
            pulse.os,
            pulse.databaseKind,
            pulse.deploymentKind,
            pulse.features.email ? 1 : 0,
            pulse.features.sso ? 1 : 0,
            pulse.features.assistant ? 1 : 0,
            pulse.labsEnabled,
            pulse.counts.projects,
            pulse.counts.members,
            pulse.counts.publicationsPerWeek,
            pulse.counts.platformKinds
        )
        .run()
    return (result.meta.changes ?? 0) === 0
}

/** Deletes raw pulses older than the retention window. Runs from the daily cron. */
export async function prunePulses(db: D1Database, now: number): Promise<void> {
    await db
        .prepare('DELETE FROM pulses WHERE received_at < ?')
        .bind(now - rawRetentionMs)
        .run()
}

interface MutableGroup {
    versionFamily: string
    os: string
    databaseKind: string
    deploymentKind: string
    installations: number
    features: Record<string, number>
    labsEnabled: Record<string, number>
    counts: {
        projects: Record<string, number>
        members: Record<string, number>
        publicationsPerWeek: Record<string, number>
        platformKinds: Record<string, number>
    }
}

function bump(record: Record<string, number>, key: string): void {
    record[key] = (record[key] ?? 0) + 1
}

function foldWeek(rows: readonly PulseRow[]): WeekStats['groups'] {
    const groups = new Map<string, MutableGroup>()
    for (const row of rows) {
        const key = [row.version_family, row.os, row.database_kind, row.deployment_kind].join(
            '\u0000'
        )
        let group = groups.get(key)
        if (group === undefined) {
            group = {
                versionFamily: row.version_family,
                os: row.os,
                databaseKind: row.database_kind,
                deploymentKind: row.deployment_kind,
                installations: 0,
                features: {},
                labsEnabled: {},
                counts: { projects: {}, members: {}, publicationsPerWeek: {}, platformKinds: {} },
            }
            groups.set(key, group)
        }
        group.installations += 1
        if (row.feature_email === 1) bump(group.features, 'email')
        if (row.feature_sso === 1) bump(group.features, 'sso')
        if (row.feature_assistant === 1) bump(group.features, 'assistant')
        bump(group.labsEnabled, row.labs_enabled)
        bump(group.counts.projects, row.count_projects)
        bump(group.counts.members, row.count_members)
        bump(group.counts.publicationsPerWeek, row.count_publications_per_week)
        bump(group.counts.platformKinds, row.count_platform_kinds)
    }
    return [...groups.values()]
        .sort(
            (a, b) =>
                a.versionFamily.localeCompare(b.versionFamily) ||
                a.os.localeCompare(b.os) ||
                a.databaseKind.localeCompare(b.databaseKind) ||
                a.deploymentKind.localeCompare(b.deploymentKind)
        )
        .map(group => {
            const dimensions = {
                versionFamily: group.versionFamily,
                os: group.os,
                databaseKind: group.databaseKind,
                deploymentKind: group.deploymentKind,
            }
            // Small cells stay out of the stats read (SPEC-024).
            if (group.installations < smallCellThreshold) {
                return { ...dimensions, installations: null, suppressed: true }
            }
            return {
                ...dimensions,
                installations: group.installations,
                suppressed: false,
                features: group.features,
                labsEnabled: group.labsEnabled,
                counts: group.counts,
            }
        })
}

/**
 * Weekly aggregates read from the stored pulses. With a week, only that
 * week; without one, the most recent weeks that hold pulses.
 */
export async function weeklyStats(db: D1Database, week?: string): Promise<readonly WeekStats[]> {
    let weeks: readonly string[]
    if (week !== undefined) {
        weeks = [week]
    } else {
        const found = await db
            .prepare('SELECT DISTINCT week FROM pulses ORDER BY week DESC LIMIT ?')
            .bind(statsWeekLimit)
            .all<{ week: string }>()
        weeks = found.results.map(row => row.week)
    }
    const stats: WeekStats[] = []
    for (const current of weeks) {
        const rows = await db
            .prepare('SELECT * FROM pulses WHERE week = ?')
            .bind(current)
            .all<PulseRow>()
        stats.push({ week: current, groups: foldWeek(rows.results) })
    }
    return stats
}
