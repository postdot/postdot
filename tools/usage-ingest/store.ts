import type { Database } from 'bun:sqlite'

// The pulse schema lives in @postdot/core (SPEC-024). This file is imported
// directly so the reference service stays dependency-free: no workspace
// entry, no lockfile change, and the same validator the sender runs.
import { isoWeekOf, type UsagePulse } from '../../packages/core/src/usage-telemetry.ts'

export const rawRetentionMs = 14 * 24 * 60 * 60 * 1000
export const totalsRetentionMs = 365 * 24 * 60 * 60 * 1000
export const pruneEveryMs = 60 * 60 * 1000
export const smallCellThreshold = 5

interface TotalsBody {
    features: Record<string, number>
    labsEnabled: Record<string, number>
    counts: {
        projects: Record<string, number>
        members: Record<string, number>
        publicationsPerWeek: Record<string, number>
        platformKinds: Record<string, number>
    }
}

function emptyTotals(): TotalsBody {
    return {
        features: {},
        labsEnabled: {},
        counts: { projects: {}, members: {}, publicationsPerWeek: {}, platformKinds: {} },
    }
}

function bump(record: Record<string, number>, key: string) {
    record[key] = (record[key] ?? 0) + 1
}

function foldPulse(body: TotalsBody, pulse: UsagePulse) {
    for (const [key, enabled] of Object.entries(pulse.features)) {
        if (enabled) bump(body.features, key)
    }
    bump(body.labsEnabled, pulse.labsEnabled)
    bump(body.counts.projects, pulse.counts.projects)
    bump(body.counts.members, pulse.counts.members)
    bump(body.counts.publicationsPerWeek, pulse.counts.publicationsPerWeek)
    bump(body.counts.platformKinds, pulse.counts.platformKinds)
}

export interface IngestStore {
    readonly database: Database
    record(pulse: UsagePulse, receivedAt: number): { readonly deduplicated: boolean }
    prune(now: number): void
    report(week: string): unknown
}

/**
 * Raw pulses, deduplicated by nonce, and weekly aggregate totals (SPEC-024).
 * The request address is never passed in here: the handler does not read it,
 * so nothing about the connection can reach storage by accident. Counts are
 * unauthenticated and best-effort: anyone can submit a forged pulse, so
 * totals are a signal, never a billing record.
 */
export function createIngestStore(database: Database): IngestStore {
    database.exec(`
        CREATE TABLE IF NOT EXISTS pulses (
            nonce TEXT PRIMARY KEY,
            received_at INTEGER NOT NULL,
            week TEXT NOT NULL,
            version_family TEXT NOT NULL,
            os TEXT NOT NULL,
            database_kind TEXT NOT NULL,
            deployment_kind TEXT NOT NULL,
            features_json TEXT NOT NULL,
            labs_enabled TEXT NOT NULL,
            counts_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS weekly_totals (
            week TEXT NOT NULL,
            version_family TEXT NOT NULL,
            os TEXT NOT NULL,
            database_kind TEXT NOT NULL,
            deployment_kind TEXT NOT NULL,
            installations INTEGER NOT NULL,
            body_json TEXT NOT NULL,
            PRIMARY KEY (week, version_family, os, database_kind, deployment_kind)
        );
    `)

    const insertPulse = database.query(`
        INSERT INTO pulses (
            nonce, received_at, week, version_family, os, database_kind,
            deployment_kind, features_json, labs_enabled, counts_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (nonce) DO NOTHING
    `)
    const readTotal = database.query(`
        SELECT installations, body_json AS bodyJson FROM weekly_totals
        WHERE week = ? AND version_family = ? AND os = ?
          AND database_kind = ? AND deployment_kind = ?
    `)
    const writeTotal = database.query(`
        INSERT INTO weekly_totals (
            week, version_family, os, database_kind, deployment_kind,
            installations, body_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (week, version_family, os, database_kind, deployment_kind)
        DO UPDATE SET installations = excluded.installations, body_json = excluded.body_json
    `)

    const recordOnce = database.transaction(
        (pulse: UsagePulse, receivedAt: number): { readonly deduplicated: boolean } => {
            const inserted = insertPulse.run(
                pulse.nonce,
                receivedAt,
                pulse.week,
                pulse.versionFamily,
                pulse.os,
                pulse.databaseKind,
                pulse.deploymentKind,
                JSON.stringify(pulse.features),
                pulse.labsEnabled,
                JSON.stringify(pulse.counts)
            )
            if (inserted.changes === 0) return { deduplicated: true }

            const key = [
                pulse.week,
                pulse.versionFamily,
                pulse.os,
                pulse.databaseKind,
                pulse.deploymentKind,
            ] as const
            const existing = readTotal.get(...key) as {
                installations: number
                bodyJson: string
            } | null
            const body: TotalsBody =
                existing === null ? emptyTotals() : (JSON.parse(existing.bodyJson) as TotalsBody)
            foldPulse(body, pulse)
            writeTotal.run(...key, (existing?.installations ?? 0) + 1, JSON.stringify(body))
            return { deduplicated: false }
        }
    )

    return {
        database,
        record(pulse, receivedAt) {
            return recordOnce(pulse, receivedAt)
        },
        prune(now) {
            database.query('DELETE FROM pulses WHERE received_at < ?').run(now - rawRetentionMs)
            const totalsWeek = isoWeekOf(new Date(now - totalsRetentionMs))
            database.query('DELETE FROM weekly_totals WHERE week < ?').run(totalsWeek)
        },
        report(week) {
            const rows = database
                .query(
                    `SELECT version_family AS versionFamily, os,
                            database_kind AS databaseKind, deployment_kind AS deploymentKind,
                            installations, body_json AS bodyJson
                     FROM weekly_totals WHERE week = ?
                     ORDER BY version_family, os, database_kind, deployment_kind`
                )
                .all(week) as Array<{
                versionFamily: string
                os: string
                databaseKind: string
                deploymentKind: string
                installations: number
                bodyJson: string
            }>
            return {
                week,
                groups: rows.map(row => {
                    const dimensions = {
                        versionFamily: row.versionFamily,
                        os: row.os,
                        databaseKind: row.databaseKind,
                        deploymentKind: row.deploymentKind,
                    }
                    // Small cells stay out of any public report (SPEC-024).
                    if (row.installations < smallCellThreshold) {
                        return { ...dimensions, installations: null, suppressed: true }
                    }
                    return {
                        ...dimensions,
                        installations: row.installations,
                        suppressed: false,
                        ...(JSON.parse(row.bodyJson) as TotalsBody),
                    }
                }),
            }
        },
    }
}
