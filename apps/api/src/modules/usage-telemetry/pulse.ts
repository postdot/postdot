import { existsSync } from 'node:fs'

import {
    buildUsagePulse,
    isoWeekOf,
    mapUsageArchKind,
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
              | 'not_due'
              | 'send_failed'
      }

export function detectDeploymentKind(
    dockerMarkerExists: () => boolean = () => existsSync('/.dockerenv')
): UsageDeploymentKind {
    return dockerMarkerExists() ? 'docker' : 'other'
}

export function resolveUsageTelemetryEndpoint(override?: string): string {
    return (override ?? builtInUsageTelemetryEndpoint).trim()
}

export function isUsagePulseDue(lastSentAt: number | null, now: number): boolean {
    return lastSentAt === null || now - lastSentAt >= usagePulseIntervalMs
}

export function nextUsagePulseAt(lastSentAt: number | null): number | null {
    return lastSentAt === null ? null : lastSentAt + usagePulseIntervalMs
}

/**
 * Builds and, when allowed, sends the weekly pulse. Sending needs every gate:
 * the saved switch on, no `DO_NOT_TRACK` override, a configured endpoint and
 * seven days since the last successful send. Returns the reason when it holds.
 */
export function createUsagePulseService(options: UsagePulseServiceOptions) {
    const now = options.now ?? Date.now
    const createNonce = options.nonce ?? (() => crypto.randomUUID())
    const deploymentKind = options.deploymentKind ?? (() => detectDeploymentKind())
    const fetchFn = options.fetchFn ?? fetch
    const endpoint = resolveUsageTelemetryEndpoint(options.endpointOverride)

    async function buildNextPulse(): Promise<UsagePulse> {
        const at = now()
        const [context, counts, labs] = await Promise.all([
            options.context(),
            options.counts.readCounts(at),
            options.labsSettings.list(),
        ])
        const labsRecord: Record<string, boolean> = {}
        for (const feature of labs) labsRecord[feature.id] = feature.enabled
        return buildUsagePulse({
            week: isoWeekOf(new Date(at)),
            nonce: createNonce(),
            versionFamily: usageVersionFamily(context.version),
            os: mapUsageOsKind(process.platform),
            arch: mapUsageArchKind(process.arch),
            databaseKind: context.databaseKind,
            deploymentKind: deploymentKind(),
            features: context.features,
            labs: labsRecord,
            projects: counts.projects,
            members: counts.members,
            publicationsPerWeek: counts.publicationsPerWeek,
            channelsByPlatform: counts.channelsByPlatform,
        })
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
        const at = now()
        if (!isUsagePulseDue(settings.lastSentAt, at)) return { sent: false, reason: 'not_due' }
        const pulse = validateUsagePulse(await buildNextPulse())
        try {
            const response = await fetchFn(endpoint, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(pulse),
                signal: AbortSignal.timeout(10_000),
            })
            if (!response.ok) return { sent: false, reason: 'send_failed' }
        } catch {
            return { sent: false, reason: 'send_failed' }
        }
        await options.settings.recordSent(now())
        return { sent: true, pulse }
    }

    return {
        buildNextPulse,
        attemptSend,
        effectiveEnabled,
        readonly endpointConfigured: endpoint !== '',
        endpoint,
    }
}

export type UsagePulseService = ReturnType<typeof createUsagePulseService>
