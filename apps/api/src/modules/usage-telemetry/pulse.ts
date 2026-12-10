import { existsSync } from 'node:fs'

import {
    buildUsagePulse,
    isoWeekOf,
    mapUsageOsKind,
    usageVersionFamily,
    validateUsagePulse,
    type UsageDeploymentKind,
    type UsagePulse,
    type UsagePulseFeatures,
} from '@postdot/core'
import type {
    InstallationLabsSettingsStore,
    InstallationUsageTelemetryStore,
    UsageCountsStore,
} from '@postdot/db'

import { builtInUsageTelemetryEndpoint } from './endpoint'

export const usagePulseIntervalMs = 7 * 24 * 60 * 60 * 1000

/** Shown in previews in place of the nonce a real send generates (SPEC-024). */
export const usagePulsePreviewNonce = '<generated-at-send>'

/**
 * Built-in contract ids shipped with this build. The API layer owns provider
 * names (ADR-091 keeps them out of the shared database modules); a built-in
 * channel whose contract is not listed here buckets as `other` in the count.
 */
export const knownUsagePlatformKinds: ReadonlySet<string> = new Set([
    'bluesky',
    'devto',
    'discord',
    'facebook',
    'instagram',
    'linkedin',
    'mastodon',
    'telegram',
    'x',
    'youtube',
])

const hourMs = 60 * 60 * 1000
const failureBackoffsMs = [hourMs, 6 * hourMs, 24 * hourMs] as const

/** Delay before the next retry after `failures` failed attempts: 1 h, 6 h, then 24 h. */
export function usageFailureBackoffMs(failures: number): number {
    const index = Math.min(Math.max(failures, 1) - 1, failureBackoffsMs.length - 1)
    return failureBackoffsMs[index] ?? failureBackoffsMs[0]
}

/** Random first-send delay inside the first week, so installations do not pulse in lockstep. */
export function usageFirstSendDelayMs(random: () => number): number {
    return Math.floor(random() * usagePulseIntervalMs)
}

export interface UsageTelemetryContext {
    readonly version: string | null
    readonly databaseKind: 'sqlite' | 'postgres'
    readonly features: UsagePulseFeatures
}

export interface UsagePulseServiceOptions {
    readonly settings: InstallationUsageTelemetryStore
    readonly counts: UsageCountsStore
    readonly labsSettings: InstallationLabsSettingsStore
    readonly context: () => Promise<UsageTelemetryContext> | UsageTelemetryContext
    readonly endpointOverride?: string
    readonly doNotTrack?: boolean
    readonly now?: () => number
    readonly nonce?: () => string
    readonly random?: () => number
    readonly deploymentKind?: () => UsageDeploymentKind
    readonly fetchFn?: typeof fetch
}

export type UsagePulseAttempt =
    | { readonly sent: true; readonly pulse: UsagePulse }
    | {
          readonly sent: false
          readonly reason:
              | 'opted_out'
              | 'do_not_track'
              | 'endpoint_unset'
              | 'notice_not_shown'
              | 'not_due'
              | 'send_failed'
      }

export function detectDeploymentKind(
    dockerMarkerExists: () => boolean = () => existsSync('/.dockerenv')
): UsageDeploymentKind {
    return dockerMarkerExists() ? 'docker' : 'other'
}

const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1'])

/**
 * Why an endpoint cannot be used, or null when it can. Unset is a valid
 * state (nothing sends). A set endpoint must be https with no credentials,
 * except plain http to a loopback address for local ingest testing. Any
 * other value fails closed: the sender treats it as unset.
 */
export function usageTelemetryEndpointProblem(raw: string): string | null {
    const value = raw.trim()
    if (value === '') return null
    let url: URL
    try {
        url = new URL(value)
    } catch {
        return 'not a URL'
    }
    if (url.username !== '' || url.password !== '') return 'must not carry credentials'
    if (url.protocol === 'https:') return null
    if (url.protocol === 'http:' && loopbackHosts.has(url.hostname)) return null
    return 'must use https'
}

export function resolveUsageTelemetryEndpoint(override?: string): string {
    const raw = (override ?? builtInUsageTelemetryEndpoint).trim()
    return usageTelemetryEndpointProblem(raw) === null ? raw : ''
}

export function isUsagePulseDue(lastSentAt: number | null, now: number): boolean {
    return lastSentAt === null || now - lastSentAt >= usagePulseIntervalMs
}

export function nextUsagePulseAt(lastSentAt: number | null): number | null {
    return lastSentAt === null ? null : lastSentAt + usagePulseIntervalMs
}

/**
 * Builds and, when allowed, sends the weekly pulse. Sending needs every gate:
 * the saved switch on, no `DO_NOT_TRACK` override, a valid configured
 * endpoint, the disclosure notice shown to an administrator in the current
 * endpoint cycle, and the schedule (random first-send delay, seven-day
 * spacing, failure backoff). The pending nonce and week persist with the
 * attempt and are reused until the ingest acknowledges a send.
 */
export function createUsagePulseService(options: UsagePulseServiceOptions) {
    const now = options.now ?? Date.now
    const createNonce = options.nonce ?? (() => crypto.randomUUID())
    const random = options.random ?? Math.random
    const deploymentKind = options.deploymentKind ?? (() => detectDeploymentKind())
    const fetchFn = options.fetchFn ?? fetch
    const rawEndpoint = (options.endpointOverride ?? builtInUsageTelemetryEndpoint).trim()
    const endpointProblem = usageTelemetryEndpointProblem(rawEndpoint)
    const endpoint = endpointProblem === null ? rawEndpoint : ''

    async function buildPulseWith(nonce: string, week: string): Promise<UsagePulse> {
        const at = now()
        const [context, counts, labs] = await Promise.all([
            options.context(),
            options.counts.readCounts(at),
            options.labsSettings.list(),
        ])
        return buildUsagePulse({
            week,
            nonce,
            versionFamily: usageVersionFamily(context.version),
            os: mapUsageOsKind(process.platform),
            databaseKind: context.databaseKind,
            deploymentKind: deploymentKind(),
            features: context.features,
            labsEnabled: labs.filter(feature => feature.enabled).length,
            projects: counts.projects,
            members: counts.members,
            publicationsPerWeek: counts.publicationsPerWeek,
            platformKinds: counts.platformKinds,
        })
    }

    async function buildNextPulse(): Promise<UsagePulse> {
        return buildPulseWith(createNonce(), isoWeekOf(new Date(now())))
    }

    async function effectiveEnabled(): Promise<boolean> {
        if (options.doNotTrack === true) return false
        return (await options.settings.read()).enabled
    }

    async function attemptSend(): Promise<UsagePulseAttempt> {
        const settings = await options.settings.read()
        if (options.doNotTrack === true) return { sent: false, reason: 'do_not_track' }
        if (!settings.enabled) return { sent: false, reason: 'opted_out' }
        if (endpoint === '') return { sent: false, reason: 'endpoint_unset' }
        // Nothing sends before an administrator has been shown the notice in
        // the current endpoint cycle (SPEC-024 disclosure gate).
        const shownForCycle = settings.noticeShownAt !== null && settings.noticeShownWithEndpoint
        if (!shownForCycle) return { sent: false, reason: 'notice_not_shown' }

        const at = now()
        if (settings.nextAttemptAt !== null && at < settings.nextAttemptAt) {
            return { sent: false, reason: 'not_due' }
        }
        if (settings.lastSentAt === null && settings.nextAttemptAt === null) {
            await options.settings.armNextAttempt(at + usageFirstSendDelayMs(random))
            return { sent: false, reason: 'not_due' }
        }
        if (!isUsagePulseDue(settings.lastSentAt, at)) return { sent: false, reason: 'not_due' }

        const nonce = settings.pendingNonce ?? createNonce()
        const week = settings.pendingWeek ?? isoWeekOf(new Date(at))
        const backoff = usageFailureBackoffMs(settings.failureCount + 1)

        let pulse: UsagePulse
        try {
            pulse = validateUsagePulse(await buildPulseWith(nonce, week))
        } catch {
            await options.settings.recordFailure(at, 'invalid_pulse', at + backoff)
            return { sent: false, reason: 'send_failed' }
        }
        await options.settings.recordPending(pulse.nonce, pulse.week)

        let response: Response
        try {
            response = await fetchFn(endpoint, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(pulse),
                signal: AbortSignal.timeout(10_000),
            })
        } catch {
            await options.settings.recordFailure(at, 'failed', at + backoff)
            return { sent: false, reason: 'send_failed' }
        }
        if (!response.ok) {
            await options.settings.recordFailure(at, 'failed', at + backoff)
            return { sent: false, reason: 'send_failed' }
        }
        await options.settings.recordSent(now())
        return { sent: true, pulse }
    }

    return {
        buildNextPulse,
        attemptSend,
        effectiveEnabled,
        endpointConfigured: endpoint !== '',
        endpoint,
        endpointProblem,
    }
}

export type UsagePulseService = ReturnType<typeof createUsagePulseService>
