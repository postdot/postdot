import { randomUUID } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { statfs } from 'node:fs/promises'
import { isIP } from 'node:net'
import { dirname } from 'node:path'
import { connect as tlsConnect } from 'node:tls'

import type { DatabaseHandle } from '@postdot/db'
import type { MediaStore } from '@postdot/media'
import { createTransport } from 'nodemailer'

import { fixedPlatformHosts, instancePlatformHosts } from '../../providers/diagnostic-hosts'
import type { TelemetryStatusSummary } from '../../telemetry'
import { assistantHostErrors, type AssistantHostState } from '../assistant/leadership'
import type { PostdotSmtpConfig } from '../email/delivery'
import type { EmailSettingsService } from '../email/settings'
import { computeReadinessChecks, type HealthRuntime, type ReadinessChecks } from '../health/routes'
import type { OidcSettingsService } from '../sign-in/oidc-settings'
import { describeOidcDiscoveryProblem, describeSmtpProblem } from './problem-recorder'

export const DIAGNOSTICS_TOTAL_TIMEOUT_MS = 20_000
export const DIAGNOSTICS_DATABASE_TIMEOUT_MS = 5_000
export const DIAGNOSTICS_RUNTIMES_TIMEOUT_MS = 5_000
export const DIAGNOSTICS_RECOVERY_TIMEOUT_MS = 2_000
export const DIAGNOSTICS_MEDIA_STORAGE_TIMEOUT_MS = 5_000
export const DIAGNOSTICS_EMAIL_TIMEOUT_MS = 5_000
export const DIAGNOSTICS_SSO_TIMEOUT_MS = 5_000
export const DIAGNOSTICS_PLATFORM_HOST_TIMEOUT_MS = 5_000
export const DIAGNOSTICS_CLOCK_TIMEOUT_MS = 3_000
export const DIAGNOSTICS_DISK_SPACE_TIMEOUT_MS = 3_000

const DISK_SPACE_WARNING_BYTES = 1024 * 1024 * 1024 // 1 GiB
const CLOCK_SKEW_WARNING_MS = 5_000
const CLOCK_SKEW_FAILED_MS = 60_000

export type DiagnosticCheckStatus = 'ok' | 'warning' | 'failed' | 'skipped'

export interface DiagnosticCheckResult {
    readonly id: string
    readonly status: DiagnosticCheckStatus
    readonly summary: string
    readonly detail?: string
    /** Where the check points (an address). Shown to administrators, never in the report. */
    readonly target?: string
}

export interface DiagnosticChecksRunResult {
    readonly checkedAt: number
    readonly checks: readonly DiagnosticCheckResult[]
}

export interface PlatformHostTarget {
    readonly host: string
    readonly port: number
}

export interface DiskSpaceStats {
    readonly bavail: number | bigint
    readonly bsize: number | bigint
}

export interface DiagnosticsDiskPaths {
    readonly sqliteFileName?: string
    readonly localMediaDirectory?: string
}

export type SmtpVerifier = (smtp: PostdotSmtpConfig, timeoutMs: number) => Promise<void>
export type PlatformHostProbe = (target: PlatformHostTarget, timeoutMs: number) => Promise<void>
export type DiskSpaceReader = (path: string) => Promise<DiskSpaceStats>

export interface DiagnosticsChecksTimeouts {
    readonly totalMs?: number
    readonly databaseMs?: number
    readonly runtimesMs?: number
    readonly recoveryMs?: number
    readonly mediaStorageMs?: number
    readonly emailMs?: number
    readonly ssoMs?: number
    readonly platformHostMs?: number
    readonly clockMs?: number
    readonly diskSpaceMs?: number
}

export interface DiagnosticsChecksServiceOptions {
    readonly database: DatabaseHandle
    readonly runtime?: HealthRuntime
    readonly mediaStore?: MediaStore
    readonly mediaDriver?: 'local' | 's3'
    readonly diskPaths?: DiagnosticsDiskPaths
    readonly emailSettings?: Pick<EmailSettingsService, 'current'>
    readonly oidcSettings?: Pick<OidcSettingsService, 'current' | 'checkDiscovery'>
    readonly assistantState?: () => Promise<AssistantDiagnosticsState>
    /**
     * The Assistant browser (SPEC-022 PR 5): readiness and how many sessions
     * are live. Nothing visual: a frame, a page or an address never reaches
     * diagnostics.
     */
    readonly browser?: () => Promise<BrowserDiagnosticsState>
    /** OpenTelemetry export state read from the standard OTEL_* variables. */
    readonly telemetry?: TelemetryStatusSummary
    readonly listConfiguredApplicationProviders?: () => Promise<readonly string[]>
    readonly verifySmtp?: SmtpVerifier
    readonly probePlatformHost?: PlatformHostProbe
    readonly readDiskSpace?: DiskSpaceReader
    readonly now?: () => number
    readonly createProbeId?: () => string
    readonly timeouts?: DiagnosticsChecksTimeouts
}

export interface BrowserDiagnosticsState {
    readonly ready: boolean
    readonly state: 'connected' | 'not_configured' | 'unreachable'
    readonly liveSessions: number
    readonly maxLiveSessions: number
}

function summarizeBrowser(state: BrowserDiagnosticsState): DiagnosticCheckResult {
    return {
        id: 'browser',
        status:
            state.state === 'not_configured'
                ? 'skipped'
                : state.state === 'connected'
                  ? 'ok'
                  : 'failed',
        summary:
            state.state === 'connected'
                ? 'The Assistant browser service is connected.'
                : state.state === 'not_configured'
                  ? 'The Assistant browser service is not configured.'
                  : 'The Assistant browser service is unreachable.',
        detail: `Live browser sessions: ${state.liveSessions} of ${state.maxLiveSessions}. The start queue is counted per API process.`,
    }
}

export interface AssistantDiagnosticsState extends AssistantHostState {
    readonly configured: boolean
    readonly host: 'local' | 'remote' | 'none'
    readonly address?: string | null | undefined
}

function summarizeAssistant(state: AssistantDiagnosticsState): DiagnosticCheckResult {
    const host = {
        local: 'Conversations are assigned to this server.',
        remote: 'Conversations are assigned to another server.',
        none: 'No Assistant leader is known.',
    }[state.host]
    const lastError =
        state.lastError === undefined ? 'none recorded.' : assistantHostErrors[state.lastError]
    return {
        id: 'assistant',
        status: !state.configured ? 'skipped' : state.ready ? 'ok' : 'failed',
        summary: !state.configured
            ? 'The Assistant is not configured.'
            : state.ready
              ? 'The Assistant conversation runtime is ready.'
              : 'The Assistant conversation runtime is unavailable.',
        detail: `${host} Last error: ${lastError}`,
        ...(state.address ? { target: state.address } : {}),
    }
}

export interface DiagnosticsChecksService {
    runChecks(): Promise<DiagnosticChecksRunResult>
}

class CheckTimeoutError extends Error {
    constructor(readonly timeoutMs: number) {
        super(`Check timed out after ${timeoutMs} ms`)
        this.name = 'CheckTimeoutError'
    }
}

class PlatformProbeError extends Error {
    constructor(
        readonly step: 'dns' | 'tls' | 'timeout',
        message: string
    ) {
        super(message)
        this.name = 'PlatformProbeError'
    }
}

function withTimeout<T>(operation: () => Promise<T>, timeoutMs: number): Promise<T> {
    if (timeoutMs <= 0) {
        return Promise.reject(new CheckTimeoutError(0))
    }
    return new Promise<T>((resolve, reject) => {
        let settled = false
        const timer = setTimeout(() => {
            if (settled) return
            settled = true
            reject(new CheckTimeoutError(timeoutMs))
        }, timeoutMs)

        Promise.resolve()
            .then(operation)
            .then(
                value => {
                    if (settled) return
                    settled = true
                    clearTimeout(timer)
                    resolve(value)
                },
                error => {
                    if (settled) return
                    settled = true
                    clearTimeout(timer)
                    reject(error)
                }
            )
    })
}

async function defaultVerifySmtp(smtp: PostdotSmtpConfig, timeoutMs: number): Promise<void> {
    const transport = createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        connectionTimeout: timeoutMs,
        greetingTimeout: timeoutMs,
        socketTimeout: timeoutMs,
        ...(smtp.username ? { auth: { user: smtp.username, pass: smtp.password ?? '' } } : {}),
    })
    try {
        await transport.verify()
    } finally {
        transport.close()
    }
}

async function defaultProbePlatformHost(
    target: PlatformHostTarget,
    timeoutMs: number
): Promise<void> {
    const startedAt = Date.now()
    let resolved: { readonly address: string; readonly family: number }
    try {
        resolved = await withTimeout(() => dnsLookup(target.host), timeoutMs)
    } catch (error) {
        if (error instanceof CheckTimeoutError) {
            throw new PlatformProbeError('timeout', 'DNS lookup timed out')
        }
        throw new PlatformProbeError('dns', 'DNS lookup failed')
    }

    const remainingMs = Math.max(1, timeoutMs - (Date.now() - startedAt))
    await new Promise<void>((resolve, reject) => {
        let settled = false
        const socket = tlsConnect({
            host: resolved.address,
            port: target.port,
            ...(isIP(target.host) === 0 ? { servername: target.host } : {}),
            rejectUnauthorized: true,
        })

        const finish = (error?: Error) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            socket.destroy()
            if (error) reject(error)
            else resolve()
        }

        const timer = setTimeout(() => {
            finish(new PlatformProbeError('timeout', 'TLS handshake timed out'))
        }, remainingMs)

        socket.once('secureConnect', () => finish())
        socket.once('error', () => {
            finish(new PlatformProbeError('tls', 'TLS handshake failed'))
        })
    })
}

function streamFromBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(bytes)
            controller.close()
        },
    })
}

async function readStreamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            chunks.push(value)
            total += value.byteLength
        }
    } finally {
        reader.releaseLock()
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.byteLength
    }
    return merged
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.byteLength !== b.byteLength) return false
    for (let index = 0; index < a.byteLength; index += 1) {
        if (a[index] !== b[index]) return false
    }
    return true
}

function formatGiB(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) {
        return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GiB`
    }
    if (bytes >= 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(0)} MiB`
    }
    return `${bytes} B`
}

function isFileBackedSqlitePath(fileName: string | undefined): fileName is string {
    if (!fileName) return false
    const trimmed = fileName.trim()
    if (trimmed.length === 0) return false
    if (trimmed === ':memory:' || trimmed.startsWith('file::memory:')) return false
    return true
}

function parseInstanceTarget(endpointUrl: string): PlatformHostTarget | null {
    try {
        // A Nostr connection stores its relay set in one column, so the check
        // probes the first relay: any of them failing DNS or TLS is the signal.
        const parsed = new URL(endpointUrl.trim().split(/\s+/u)[0] ?? '')
        if (!parsed.hostname) return null
        const port = parsed.port
            ? Number.parseInt(parsed.port, 10)
            : parsed.protocol === 'http:' || parsed.protocol === 'ws:'
              ? 80
              : 443
        if (!Number.isInteger(port) || port < 1 || port > 65_535) return null
        return { host: parsed.hostname.toLowerCase(), port }
    } catch {
        return null
    }
}

function summarizeRuntimes(checks: ReadinessChecks): DiagnosticCheckResult {
    if (
        checks.scheduler === 'not_configured' &&
        checks.mediaMaintenance === 'not_configured' &&
        checks.notifications === 'not_configured'
    ) {
        return {
            id: 'runtimes',
            status: 'skipped',
            summary: 'Background runtimes are not configured in this process.',
        }
    }

    const detail = `scheduler=${checks.scheduler}, media_maintenance=${checks.mediaMaintenance}, notifications=${checks.notifications}`

    if (checks.topology?.role === 'follower') {
        return {
            id: 'runtimes',
            status: 'ok',
            summary: 'This server is a follower. The leader runs background workers.',
            detail,
        }
    }

    const states = [checks.scheduler, checks.mediaMaintenance, checks.notifications]
    if (states.some(state => state === 'failed' || state === 'stopped')) {
        return {
            id: 'runtimes',
            status: 'failed',
            summary: 'One or more background runtimes are stopped or failed.',
            detail,
        }
    }

    const isActive = (state: string) => state === 'started' || state === 'running'
    const heldExpectedIdle =
        checks.recovery === 'held' &&
        (checks.scheduler === 'idle' || isActive(checks.scheduler)) &&
        (checks.mediaMaintenance === 'idle' || isActive(checks.mediaMaintenance)) &&
        isActive(checks.notifications)

    if (heldExpectedIdle && (checks.scheduler === 'idle' || checks.mediaMaintenance === 'idle')) {
        return {
            id: 'runtimes',
            status: 'ok',
            summary:
                'Background workers are paused for recovery hold while notifications remain active.',
            detail,
        }
    }

    if (
        isActive(checks.scheduler) &&
        isActive(checks.mediaMaintenance) &&
        isActive(checks.notifications)
    ) {
        return {
            id: 'runtimes',
            status: 'ok',
            summary: 'Scheduler, media maintenance, and notifications are running.',
            detail,
        }
    }

    return {
        id: 'runtimes',
        status: 'warning',
        summary: 'One or more background runtimes are not fully active.',
        detail,
    }
}

export function createDiagnosticsChecksService(
    options: DiagnosticsChecksServiceOptions
): DiagnosticsChecksService {
    const now = options.now ?? Date.now
    const createProbeId = options.createProbeId ?? randomUUID
    const verifySmtp = options.verifySmtp ?? defaultVerifySmtp
    const probePlatformHost = options.probePlatformHost ?? defaultProbePlatformHost
    const readDiskSpace: DiskSpaceReader = options.readDiskSpace ?? statfsNearestExisting

    const totalTimeoutMs = options.timeouts?.totalMs ?? DIAGNOSTICS_TOTAL_TIMEOUT_MS
    const databaseTimeoutMs = options.timeouts?.databaseMs ?? DIAGNOSTICS_DATABASE_TIMEOUT_MS
    const runtimesTimeoutMs = options.timeouts?.runtimesMs ?? DIAGNOSTICS_RUNTIMES_TIMEOUT_MS
    const recoveryTimeoutMs = options.timeouts?.recoveryMs ?? DIAGNOSTICS_RECOVERY_TIMEOUT_MS
    const mediaStorageTimeoutMs =
        options.timeouts?.mediaStorageMs ?? DIAGNOSTICS_MEDIA_STORAGE_TIMEOUT_MS
    const emailTimeoutMs = options.timeouts?.emailMs ?? DIAGNOSTICS_EMAIL_TIMEOUT_MS
    const ssoTimeoutMs = options.timeouts?.ssoMs ?? DIAGNOSTICS_SSO_TIMEOUT_MS
    const platformHostTimeoutMs =
        options.timeouts?.platformHostMs ?? DIAGNOSTICS_PLATFORM_HOST_TIMEOUT_MS
    const clockTimeoutMs = options.timeouts?.clockMs ?? DIAGNOSTICS_CLOCK_TIMEOUT_MS
    const diskSpaceTimeoutMs = options.timeouts?.diskSpaceMs ?? DIAGNOSTICS_DISK_SPACE_TIMEOUT_MS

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

    return {
        async runChecks(): Promise<DiagnosticChecksRunResult> {
            const checkedAt = now()
            const deadline = checkedAt + totalTimeoutMs
            const remainingBudget = (preferredMs: number) =>
                Math.max(1, Math.min(preferredMs, deadline - now()))

            const runDatabaseCheck = async (): Promise<DiagnosticCheckResult> => {
                const dialectLabel =
                    options.database.sql.dialect === 'postgres' ? 'PostgreSQL' : 'SQLite'
                const startedAt = now()
                try {
                    await withTimeout(
                        () => options.database.sql.statement('select 1').get(),
                        remainingBudget(databaseTimeoutMs)
                    )
                    const elapsedMs = Math.max(0, now() - startedAt)
                    return {
                        id: 'database',
                        status: 'ok',
                        summary: `${dialectLabel} answered in ${elapsedMs} ms.`,
                    }
                } catch (error) {
                    if (error instanceof CheckTimeoutError) {
                        return {
                            id: 'database',
                            status: 'failed',
                            summary: `${dialectLabel} check timed out.`,
                        }
                    }
                    return {
                        id: 'database',
                        status: 'failed',
                        summary: `${dialectLabel} did not answer the probe query.`,
                    }
                }
            }

            const runRuntimesCheck = async (): Promise<DiagnosticCheckResult> => {
                try {
                    const readiness = await withTimeout(
                        () => computeReadinessChecks(options.database, options.runtime),
                        remainingBudget(runtimesTimeoutMs)
                    )
                    return summarizeRuntimes(readiness)
                } catch (error) {
                    if (error instanceof CheckTimeoutError) {
                        return {
                            id: 'runtimes',
                            status: 'failed',
                            summary: 'Background runtime check timed out.',
                        }
                    }
                    return {
                        id: 'runtimes',
                        status: 'failed',
                        summary: 'Background runtime state could not be inspected.',
                    }
                }
            }

            const runRecoveryCheck = async (): Promise<DiagnosticCheckResult> => {
                try {
                    return await withTimeout(async () => {
                        if (!options.runtime?.recovery) {
                            return {
                                id: 'recovery_hold',
                                status: 'skipped',
                                summary: 'Recovery hold is not configured in this process.',
                            }
                        }
                        if (options.runtime.recovery.held()) {
                            return {
                                id: 'recovery_hold',
                                status: 'warning',
                                summary:
                                    'Recovery hold is active; scheduled publishing and writes are paused.',
                            }
                        }
                        return {
                            id: 'recovery_hold',
                            status: 'ok',
                            summary: 'Recovery hold is not active.',
                        }
                    }, remainingBudget(recoveryTimeoutMs))
                } catch {
                    return {
                        id: 'recovery_hold',
                        status: 'failed',
                        summary: 'Recovery hold state could not be checked.',
                    }
                }
            }

            const runMediaStorageCheck = async (): Promise<DiagnosticCheckResult> => {
                if (!options.mediaStore) {
                    return {
                        id: 'media_storage',
                        status: 'skipped',
                        summary: 'Media storage is not configured.',
                    }
                }
                const mediaStore = options.mediaStore
                const driverLabel =
                    options.mediaDriver === 's3'
                        ? 'S3 media storage'
                        : options.mediaDriver === 'local'
                          ? 'Local media storage'
                          : 'Media storage'
                const probeKey = `diagnostics/probe-${createProbeId()}.txt`
                const payload = new TextEncoder().encode('postdot-diagnostics-probe\n')

                try {
                    return await withTimeout(async () => {
                        let failedStep: 'write' | 'read' | 'verify' | 'delete' = 'write'
                        let wroteProbe = false
                        let deleteFailed = false
                        let earlyFailure: DiagnosticCheckResult | null = null
                        try {
                            await mediaStore.put(probeKey, streamFromBytes(payload), {
                                contentType: 'text/plain',
                                expectedSize: payload.byteLength,
                            })
                            wroteProbe = true

                            failedStep = 'read'
                            const readBack = await mediaStore.open(probeKey)
                            if (readBack === null) {
                                earlyFailure = {
                                    id: 'media_storage',
                                    status: 'failed',
                                    summary: `${driverLabel} did not return the probe object after writing it.`,
                                    detail: 'Step: read',
                                }
                            } else {
                                const received = await readStreamBytes(readBack.stream)
                                failedStep = 'verify'
                                if (!bytesEqual(payload, received)) {
                                    earlyFailure = {
                                        id: 'media_storage',
                                        status: 'failed',
                                        summary: `${driverLabel} returned unexpected probe bytes.`,
                                        detail: 'Step: verify',
                                    }
                                }
                            }
                        } catch {
                            earlyFailure = {
                                id: 'media_storage',
                                status: 'failed',
                                summary: `${driverLabel} failed during the ${failedStep} probe.`,
                                detail: `Step: ${failedStep}`,
                            }
                        } finally {
                            if (wroteProbe) {
                                try {
                                    await mediaStore.delete(probeKey)
                                } catch {
                                    deleteFailed = true
                                }
                            }
                        }

                        if (earlyFailure !== null) return earlyFailure
                        if (deleteFailed) {
                            return {
                                id: 'media_storage',
                                status: 'failed',
                                summary: `${driverLabel} could not delete the probe object.`,
                                detail: 'Step: delete',
                            }
                        }

                        return {
                            id: 'media_storage',
                            status: 'ok',
                            summary: `${driverLabel} passed write, read, and delete probe.`,
                        }
                    }, remainingBudget(mediaStorageTimeoutMs))
                } catch (error) {
                    if (error instanceof CheckTimeoutError) {
                        return {
                            id: 'media_storage',
                            status: 'failed',
                            summary: `${driverLabel} probe timed out.`,
                        }
                    }
                    return {
                        id: 'media_storage',
                        status: 'failed',
                        summary: `${driverLabel} probe failed.`,
                    }
                }
            }

            const runEmailCheck = async (): Promise<DiagnosticCheckResult> => {
                const smtp = options.emailSettings?.current()
                if (!smtp) {
                    return {
                        id: 'email',
                        status: 'skipped',
                        summary: 'E-mail delivery is not configured or is disabled.',
                    }
                }
                const budget = remainingBudget(emailTimeoutMs)
                try {
                    await withTimeout(() => verifySmtp(smtp, budget), budget)
                    return {
                        id: 'email',
                        status: 'ok',
                        summary: 'SMTP server accepted connection and greeting.',
                    }
                } catch (error) {
                    if (error instanceof CheckTimeoutError) {
                        return {
                            id: 'email',
                            status: 'failed',
                            summary: 'The connection to the SMTP server timed out.',
                            detail: 'Step: timeout',
                        }
                    }
                    const problem = describeSmtpProblem(error)
                    return {
                        id: 'email',
                        status: 'failed',
                        summary: problem.message,
                        detail: `Step: ${problem.reason}`,
                    }
                }
            }

            const runSingleSignOnCheck = async (): Promise<DiagnosticCheckResult> => {
                const active = options.oidcSettings?.current()
                if (!active || !options.oidcSettings) {
                    return {
                        id: 'single_sign_on',
                        status: 'skipped',
                        summary: 'Single sign-on is not configured or is disabled.',
                    }
                }
                const oidcSettings = options.oidcSettings
                const budget = remainingBudget(ssoTimeoutMs)
                try {
                    await withTimeout(
                        () => oidcSettings.checkDiscovery(active.issuerUrl, budget),
                        budget
                    )
                    return {
                        id: 'single_sign_on',
                        status: 'ok',
                        summary: 'Single sign-on discovery document is reachable and valid.',
                    }
                } catch (error) {
                    if (error instanceof CheckTimeoutError) {
                        return {
                            id: 'single_sign_on',
                            status: 'failed',
                            summary: 'Single sign-on discovery check timed out.',
                            detail: 'Code: oidc_discovery_timeout',
                        }
                    }
                    const problem = describeOidcDiscoveryProblem(error)
                    return {
                        id: 'single_sign_on',
                        status: 'failed',
                        summary: problem.message,
                        detail: `Code: ${problem.code}`,
                    }
                }
            }

            const runPlatformChecks = async (): Promise<readonly DiagnosticCheckResult[]> => {
                let configuredApps: readonly string[]
                let connectedKinds: readonly string[]
                let instanceEndpoints: readonly { kind: string; endpoint_url: string }[]
                try {
                    const [apps, connectionRows, endpointRows] = await withTimeout(
                        () =>
                            Promise.all([
                                listApplicationProviders(),
                                options.database.sql
                                    .statement<{ readonly kind: string }, []>(
                                        `select distinct p.kind as kind from publisher_connections pc inner join publishers p on p.id = pc.publisher_id`
                                    )
                                    .all(),
                                options.database.sql
                                    .statement<
                                        { readonly kind: string; readonly endpoint_url: string },
                                        []
                                    >(
                                        `select distinct p.kind, pc.endpoint_url from publisher_connections pc inner join publishers p on p.id = pc.publisher_id where pc.endpoint_url is not null`
                                    )
                                    .all(),
                            ]),
                        remainingBudget(platformHostTimeoutMs)
                    )
                    configuredApps = apps
                    connectedKinds = connectionRows.map(row => row.kind)
                    instanceEndpoints = endpointRows
                } catch {
                    return [
                        {
                            id: 'platforms',
                            status: 'failed',
                            summary: 'Configured platforms could not be loaded from the database.',
                        },
                    ]
                }

                const platformSet = new Set<string>()
                for (const providerId of configuredApps) platformSet.add(providerId)
                for (const kind of connectedKinds) {
                    if (
                        instancePlatformHosts.has(kind) ||
                        Object.hasOwn(fixedPlatformHosts, kind)
                    ) {
                        platformSet.add(kind)
                    }
                }

                const platforms = Array.from(platformSet).sort()
                if (platforms.length === 0) {
                    return [
                        {
                            id: 'platforms',
                            status: 'skipped',
                            summary: 'No platforms have configured applications or connections.',
                        },
                    ]
                }

                const probeTarget = async (
                    target: PlatformHostTarget
                ): Promise<
                    { readonly ok: true } | { readonly ok: false; readonly step: string }
                > => {
                    const budget = remainingBudget(platformHostTimeoutMs)
                    try {
                        await withTimeout(() => probePlatformHost(target, budget), budget)
                        return { ok: true }
                    } catch (error) {
                        if (error instanceof PlatformProbeError) {
                            return { ok: false, step: error.step }
                        }
                        if (error instanceof CheckTimeoutError) {
                            return { ok: false, step: 'timeout' }
                        }
                        return { ok: false, step: 'tls' }
                    }
                }

                return Promise.all(
                    platforms.map(async (platform): Promise<DiagnosticCheckResult> => {
                        const instanceLabel = instancePlatformHosts.get(platform)
                        if (instanceLabel !== undefined) {
                            const targetsByKey = new Map<string, PlatformHostTarget>()
                            let invalidCount = 0
                            for (const endpoint of instanceEndpoints) {
                                if (endpoint.kind !== platform) continue
                                const parsed = parseInstanceTarget(endpoint.endpoint_url)
                                if (parsed === null) {
                                    invalidCount += 1
                                } else {
                                    targetsByKey.set(`${parsed.host}:${parsed.port}`, parsed)
                                }
                            }
                            const targets = Array.from(targetsByKey.values())
                            if (targets.length === 0) {
                                return {
                                    id: `platform:${platform}`,
                                    status: invalidCount > 0 ? 'failed' : 'skipped',
                                    summary:
                                        invalidCount > 0
                                            ? `Configured ${instanceLabel} connection has an invalid instance URL.`
                                            : `No ${instanceLabel} instance hosts are configured.`,
                                }
                            }

                            const outcomes = await Promise.all(targets.map(probeTarget))
                            const failed = outcomes.filter(outcome => !outcome.ok)
                            if (failed.length === 0 && invalidCount === 0) {
                                const noun =
                                    targets.length === 1
                                        ? `1 ${instanceLabel} instance host`
                                        : `${targets.length} ${instanceLabel} instance hosts`
                                return {
                                    id: `platform:${platform}`,
                                    status: 'ok',
                                    summary: `${noun} passed DNS and TLS checks.`,
                                }
                            }
                            const steps = Array.from(
                                new Set(failed.map(outcome => (outcome.ok ? '' : outcome.step)))
                            ).filter(Boolean)
                            return {
                                id: `platform:${platform}`,
                                status: 'failed',
                                summary: `${failed.length + invalidCount} of ${targets.length + invalidCount} ${instanceLabel} instance hosts failed DNS or TLS checks.`,
                                ...(steps.length > 0
                                    ? { detail: `Steps: ${steps.join(', ')}` }
                                    : {}),
                            }
                        }

                        const definition = fixedPlatformHosts[platform]
                        if (!definition) {
                            return {
                                id: `platform:${platform}`,
                                status: 'skipped',
                                summary: `No API host check is defined for ${platform}.`,
                            }
                        }

                        const outcomes = await Promise.all(definition.hosts.map(probeTarget))
                        const failedHosts: string[] = []
                        const failedSteps = new Set<string>()
                        for (let index = 0; index < definition.hosts.length; index += 1) {
                            const outcome = outcomes[index]!
                            if (!outcome.ok) {
                                failedHosts.push(definition.hosts[index]!.host)
                                failedSteps.add(outcome.step)
                            }
                        }
                        if (failedHosts.length === 0) {
                            const hostList = definition.hosts.map(item => item.host).join(', ')
                            return {
                                id: `platform:${platform}`,
                                status: 'ok',
                                summary: `${definition.label} API host passed DNS and TLS checks.`,
                                detail: hostList,
                            }
                        }
                        return {
                            id: `platform:${platform}`,
                            status: 'failed',
                            summary: `${definition.label} API host check failed (${Array.from(failedSteps).join(', ')}).`,
                            detail: failedHosts.join(', '),
                        }
                    })
                )
            }

            const runClockCheck = async (): Promise<DiagnosticCheckResult> => {
                if (options.database.sql.dialect !== 'postgres') {
                    return {
                        id: 'clock',
                        status: 'skipped',
                        summary: 'Clock skew check applies only to PostgreSQL installations.',
                    }
                }
                try {
                    const startedAt = now()
                    const row = await withTimeout(
                        () =>
                            options.database.sql
                                .statement<{ readonly now_ms: number | string | bigint }, []>(
                                    'select floor(extract(epoch from now()) * 1000)::bigint as now_ms'
                                )
                                .get(),
                        remainingBudget(clockTimeoutMs)
                    )
                    const finishedAt = now()
                    if (!row) {
                        return {
                            id: 'clock',
                            status: 'failed',
                            summary: 'PostgreSQL did not return the current database time.',
                        }
                    }
                    const dbNowMs = Number(row.now_ms)
                    if (!Number.isFinite(dbNowMs)) {
                        return {
                            id: 'clock',
                            status: 'failed',
                            summary: 'PostgreSQL returned an unreadable database timestamp.',
                        }
                    }
                    const localMidpoint = Math.round((startedAt + finishedAt) / 2)
                    const skewMs = Math.abs(localMidpoint - dbNowMs)
                    if (skewMs > CLOCK_SKEW_FAILED_MS) {
                        return {
                            id: 'clock',
                            status: 'failed',
                            summary: `Server clock differs from PostgreSQL by ${(skewMs / 1000).toFixed(1)} s.`,
                        }
                    }
                    if (skewMs > CLOCK_SKEW_WARNING_MS) {
                        return {
                            id: 'clock',
                            status: 'warning',
                            summary: `Server clock differs from PostgreSQL by ${(skewMs / 1000).toFixed(1)} s.`,
                        }
                    }
                    return {
                        id: 'clock',
                        status: 'ok',
                        summary: `Server clock is within ${skewMs} ms of PostgreSQL.`,
                    }
                } catch (error) {
                    if (error instanceof CheckTimeoutError) {
                        return {
                            id: 'clock',
                            status: 'failed',
                            summary: 'Clock skew check timed out.',
                        }
                    }
                    return {
                        id: 'clock',
                        status: 'failed',
                        summary: 'Server clock could not be compared with PostgreSQL.',
                    }
                }
            }

            const runDiskSpaceCheck = async (): Promise<DiagnosticCheckResult> => {
                const targets: Array<{ readonly label: string; readonly path: string }> = []
                if (
                    options.database.sql.dialect === 'sqlite' &&
                    isFileBackedSqlitePath(options.diskPaths?.sqliteFileName)
                ) {
                    targets.push({
                        label: 'SQLite storage',
                        path: dirname(options.diskPaths.sqliteFileName),
                    })
                }
                if (options.mediaDriver === 'local' && options.diskPaths?.localMediaDirectory) {
                    targets.push({
                        label: 'Local media storage',
                        path: options.diskPaths.localMediaDirectory,
                    })
                }

                if (targets.length === 0) {
                    return {
                        id: 'disk_space',
                        status: 'skipped',
                        summary: 'No local SQLite or local media disk paths are configured.',
                    }
                }

                try {
                    const measurements = await withTimeout(
                        () =>
                            Promise.all(
                                targets.map(async target => {
                                    const stats = await readDiskSpace(target.path)
                                    const freeBytes = Number(stats.bavail) * Number(stats.bsize)
                                    if (!Number.isFinite(freeBytes) || freeBytes < 0) {
                                        throw new Error('Invalid disk space measurement')
                                    }
                                    return { label: target.label, freeBytes }
                                })
                            ),
                        remainingBudget(diskSpaceTimeoutMs)
                    )

                    const minFreeBytes = Math.min(...measurements.map(item => item.freeBytes))
                    const detail = measurements
                        .map(item => `${item.label}: ${formatGiB(item.freeBytes)} free`)
                        .join('; ')

                    if (minFreeBytes < DISK_SPACE_WARNING_BYTES) {
                        return {
                            id: 'disk_space',
                            status: 'warning',
                            summary: `Low free disk space (${formatGiB(minFreeBytes)} available).`,
                            detail,
                        }
                    }
                    return {
                        id: 'disk_space',
                        status: 'ok',
                        summary: `Sufficient free disk space (${formatGiB(minFreeBytes)} available).`,
                        detail,
                    }
                } catch (error) {
                    if (error instanceof CheckTimeoutError) {
                        return {
                            id: 'disk_space',
                            status: 'failed',
                            summary: 'Free disk space check timed out.',
                        }
                    }
                    return {
                        id: 'disk_space',
                        status: 'failed',
                        summary: 'Free disk space could not be read.',
                    }
                }
            }

            const telemetryCheck = ((): DiagnosticCheckResult => {
                const telemetry = options.telemetry
                if (!telemetry?.enabled) {
                    return {
                        id: 'telemetry',
                        status: 'skipped',
                        summary:
                            'OpenTelemetry export is off. Set OTEL_EXPORTER_OTLP_ENDPOINT to send traces and logs to a collector.',
                    }
                }
                return {
                    id: 'telemetry',
                    status: 'ok',
                    summary: `OpenTelemetry export is on as ${telemetry.serviceName} (${telemetry.protocol}).`,
                    ...(telemetry.endpointOrigin === null
                        ? {}
                        : { target: telemetry.endpointOrigin }),
                }
            })()

            const [
                database,
                runtimes,
                recoveryHold,
                mediaStorage,
                email,
                singleSignOn,
                platforms,
                clock,
                diskSpace,
                assistant,
                browser,
            ] = await Promise.all([
                runDatabaseCheck(),
                runRuntimesCheck(),
                runRecoveryCheck(),
                runMediaStorageCheck(),
                runEmailCheck(),
                runSingleSignOnCheck(),
                runPlatformChecks(),
                runClockCheck(),
                runDiskSpaceCheck(),
                options.assistantState === undefined
                    ? undefined
                    : withTimeout(options.assistantState, remainingBudget(runtimesTimeoutMs))
                          .then(summarizeAssistant)
                          .catch((): DiagnosticCheckResult => ({
                              id: 'assistant',
                              status: 'failed',
                              summary: 'The Assistant runtime could not be checked.',
                          })),
                options.browser === undefined
                    ? undefined
                    : withTimeout(options.browser, remainingBudget(runtimesTimeoutMs))
                          .then(summarizeBrowser)
                          .catch((): DiagnosticCheckResult => ({
                              id: 'browser',
                              status: 'failed',
                              summary: 'The Assistant browser could not be checked.',
                          })),
            ])

            return {
                checkedAt,
                checks: [
                    database,
                    runtimes,
                    recoveryHold,
                    mediaStorage,
                    email,
                    singleSignOn,
                    ...(assistant === undefined ? [] : [assistant]),
                    ...(browser === undefined ? [] : [browser]),
                    ...platforms,
                    clock,
                    diskSpace,
                    telemetryCheck,
                ],
            }
        },
    }
}

/**
 * Free space of the disk that holds `path`. A folder created on first use (local media)
 * may not exist yet; its nearest existing parent lives on the same disk.
 */
export async function statfsNearestExisting(path: string) {
    let current = path
    for (;;) {
        try {
            return await statfs(current)
        } catch (error) {
            const parent = dirname(current)
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === current)
                throw error
            current = parent
        }
    }
}
