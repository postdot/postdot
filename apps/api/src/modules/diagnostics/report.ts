import {
    sanitizeProblemMessage,
    type DatabaseHandle,
    type InstallationProblemsStore,
} from '@postdot/db'

import { readReleaseInfo, type ReleaseInfo } from '../../release'
import type { TelemetryStatusSummary } from '../../telemetry'
import type { EmailSettingsService } from '../email/settings'
import type { OidcSettingsService } from '../sign-in/oidc-settings'
import type { DiagnosticChecksRunResult, DiagnosticsChecksService } from './checks'

export interface DiagnosticsReportCounts {
    readonly projects: number
    readonly channels: number
    readonly publicationsByState: Readonly<Record<string, number>>
    readonly webhooksByState: Readonly<Record<string, number>>
}

export interface DiagnosticsReportServiceOptions {
    readonly database: DatabaseHandle
    readonly checks: DiagnosticsChecksService
    readonly installationProblems: InstallationProblemsStore
    readonly mediaDriver?: 'local' | 's3'
    readonly emailSettings?: Pick<EmailSettingsService, 'current'>
    readonly oidcSettings?: Pick<OidcSettingsService, 'current'>
    readonly telemetry?: TelemetryStatusSummary
    readonly listConfiguredApplicationProviders?: () => Promise<readonly string[]>
    readonly readRelease?: () => ReleaseInfo
    readonly readImageDigest?: () => string | null
    readonly now?: () => number
}

export interface DiagnosticsReportResult {
    readonly generatedAt: number
    readonly filename: string
    readonly text: string
}

export interface DiagnosticsReportService {
    buildReport(precomputedChecks?: DiagnosticChecksRunResult): Promise<DiagnosticsReportResult>
}

interface CountRow {
    readonly total: number | string | bigint
}

interface GroupedCountRow {
    readonly state: string
    readonly total: number | string | bigint
}

interface SecurityRow {
    readonly require_two_factor: number | string | bigint
}

function defaultReadImageDigest(): string | null {
    const raw = process.env.POSTDOT_IMAGE_DIGEST?.trim()
    if (!raw) return null
    if (!/^[A-Za-z0-9:_./@-]{6,160}$/.test(raw)) return null
    return raw
}

function formatGroupedCounts(counts: Readonly<Record<string, number>>): string {
    const entries = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))
    const total = entries.reduce((sum, [, count]) => sum + count, 0)
    if (entries.length === 0) return '0'
    const breakdown = entries.map(([state, count]) => `${state}: ${count}`).join(', ')
    return `${total} (${breakdown})`
}

function formatDateSegment(timestampMs: number): string {
    return new Date(timestampMs).toISOString().slice(0, 10)
}

function sanitizeSingleLine(value: string): string {
    return value.replaceAll('—', '-').replace(/\s+/gu, ' ').trim()
}

export function createDiagnosticsReportService(
    options: DiagnosticsReportServiceOptions
): DiagnosticsReportService {
    const now = options.now ?? Date.now
    const readRelease = options.readRelease ?? readReleaseInfo
    const readImageDigest = options.readImageDigest ?? defaultReadImageDigest

    const listApplicationProviders =
        options.listConfiguredApplicationProviders ??
        (async () => {
            const rows = await options.database.sql
                .statement<{ readonly provider_id: string }, []>(
                    `select distinct provider_id from provider_application_configurations where state = 'active' order by provider_id asc`
                )
                .all()
            return rows.map(row => row.provider_id)
        })

    async function readCounts(): Promise<DiagnosticsReportCounts> {
        const [projectsRow, channelsRow, publicationRows, webhookRows] = await Promise.all([
            options.database.sql
                .statement<CountRow, []>('select count(*) as total from projects')
                .get(),
            options.database.sql
                .statement<CountRow, []>('select count(*) as total from channels')
                .get(),
            options.database.sql
                .statement<GroupedCountRow, []>(
                    'select state, count(*) as total from publications where imported_at is null group by state order by state asc'
                )
                .all(),
            options.database.sql
                .statement<GroupedCountRow, []>(
                    'select state, count(*) as total from webhook_subscriptions group by state order by state asc'
                )
                .all(),
        ])

        const publicationsByState: Record<string, number> = {}
        for (const row of publicationRows) {
            publicationsByState[row.state] = Number(row.total)
        }
        const webhooksByState: Record<string, number> = {}
        for (const row of webhookRows) {
            webhooksByState[row.state] = Number(row.total)
        }

        return {
            projects: Number(projectsRow?.total ?? 0),
            channels: Number(channelsRow?.total ?? 0),
            publicationsByState,
            webhooksByState,
        }
    }

    async function readTwoFactorRequired(): Promise<boolean> {
        try {
            const row = await options.database.sql
                .statement<SecurityRow, []>(
                    `select require_two_factor from installation_security_settings where id = 'default'`
                )
                .get()
            return Number(row?.require_two_factor ?? 0) === 1
        } catch {
            return false
        }
    }

    async function listAllRecentProblems() {
        const items = []
        let before: string | undefined
        while (items.length < 500) {
            const page = await options.installationProblems.list({
                limit: Math.min(200, 500 - items.length),
                before,
            })
            items.push(...page.items)
            if (page.nextCursor === null || page.items.length === 0) break
            before = page.nextCursor
        }
        return items
    }

    return {
        async buildReport(
            precomputedChecks?: DiagnosticChecksRunResult
        ): Promise<DiagnosticsReportResult> {
            const generatedAt = now()
            const release = readRelease()
            const imageDigest = readImageDigest()

            const [checksResult, problems, counts, twoFactorRequired, appProviders] =
                await Promise.all([
                    precomputedChecks
                        ? Promise.resolve(precomputedChecks)
                        : options.checks.runChecks(),
                    listAllRecentProblems(),
                    readCounts(),
                    readTwoFactorRequired(),
                    listApplicationProviders(),
                ])

            const databaseKind = options.database.sql.dialect
            const mediaKind = options.mediaDriver ?? 'unknown'
            const emailEnabled = options.emailSettings?.current() !== undefined
            const ssoEnabled = options.oidcSettings?.current() !== undefined
            const sortedApps = Array.from(new Set(appProviders)).sort()

            const lines: string[] = [
                'Postdot Diagnostics Report',
                '==========================',
                `Generated at: ${new Date(generatedAt).toISOString()}`,
                `Version: ${release.version ?? 'unversioned'}`,
                `Revision: ${release.revision ?? 'unknown'}`,
                `Image digest: ${imageDigest ?? 'unknown'}`,
                '',
                'Configuration',
                '-------------',
                `Database: ${databaseKind}`,
                `Media storage: ${mediaKind}`,
                `E-mail: ${emailEnabled ? 'on' : 'off'}`,
                `Single sign-on: ${ssoEnabled ? 'on' : 'off'}`,
                `OpenTelemetry export: ${options.telemetry?.enabled ? `on (${options.telemetry.protocol})` : 'off'}`,
                `Two-factor required: ${twoFactorRequired ? 'yes' : 'no'}`,
                `Platform applications: ${sortedApps.length > 0 ? sortedApps.join(', ') : 'none'}`,
                '',
                'Live checks',
                '-----------',
                `Checked at: ${new Date(checksResult.checkedAt).toISOString()}`,
            ]

            for (const check of checksResult.checks) {
                const summary = sanitizeSingleLine(check.summary)
                const detail = check.detail ? ` (${sanitizeSingleLine(check.detail)})` : ''
                lines.push(`- [${check.status}] ${check.id}: ${summary}${detail}`)
            }

            const problemsHeading = `Recent problems (${problems.length})`
            lines.push(
                '',
                'Counts',
                '------',
                `Projects: ${counts.projects}`,
                `Channels: ${counts.channels}`,
                `Publications: ${formatGroupedCounts(counts.publicationsByState)}`,
                `Webhooks: ${formatGroupedCounts(counts.webhooksByState)}`,
                '',
                problemsHeading,
                '-'.repeat(problemsHeading.length)
            )

            if (problems.length === 0) {
                lines.push('None recorded in the last 14 days.')
            } else {
                for (const item of problems) {
                    const timestamp = new Date(item.occurredAt).toISOString()
                    const safeMessage = sanitizeSingleLine(
                        sanitizeProblemMessage(item.source, item.message)
                    )
                    lines.push(`- ${timestamp} [${item.source}] ${item.code}: ${safeMessage}`)
                }
            }

            lines.push('')

            return {
                generatedAt,
                filename: `postdot-diagnostics-${formatDateSegment(generatedAt)}.txt`,
                text: lines.join('\n'),
            }
        },
    }
}
