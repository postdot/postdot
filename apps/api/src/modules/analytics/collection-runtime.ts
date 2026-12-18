import {
    analyticsCollectionDueAt,
    defaultAnalyticsCollectionStepsHours,
    remainingAnalyticsCollectionSteps,
} from '@postdot/core'
import type { AnalyticsInsightsStore } from '@postdot/db'
import type { AnalyticsSettingsStore } from '@postdot/db'

/**
 * Scheduled engagement collection.
 *
 * The runtime reads the installation ladder and the per-channel opt-out, finds the published
 * posts whose next step has come, and asks each channel's provider reader once per batch.
 * It is leader-only, like every other background runtime: a second instance serves HTTP and
 * collects nothing.
 *
 * Rate limits are enforced twice. Inside a tick, each provider gets a bounded number of
 * channel calls, so a fresh installation cannot spend a day's quota in one pass. Across
 * ticks, a provider that answered `rate_limited` is left alone for a backoff window instead
 * of being retried on the next wakeup.
 */

export interface AnalyticsCollectionBatchResult {
    readonly provider: string
    readonly fetchedAt: number
    readonly inserted: number
    readonly duplicates: number
    /** The provider answered that its quota is spent; the runtime backs off. */
    readonly rateLimited?: boolean
}

export interface AnalyticsCollectionCollector {
    /**
     * Collects the given publications of one channel. Returns null when the channel cannot
     * report analytics (a manual channel, a provider without insights, a lost scope).
     */
    collect(input: {
        readonly projectId: string
        readonly subjectId: string
        readonly channelId: string
        readonly provider: string
        readonly publicationIds: readonly string[]
    }): Promise<AnalyticsCollectionBatchResult | null>
}

export interface AnalyticsCollectionRuntimeOptions {
    readonly settings: AnalyticsSettingsStore
    readonly insights: Pick<
        AnalyticsInsightsStore,
        'listCollectionCandidates' | 'listCollectionProjects'
    >
    readonly collector: AnalyticsCollectionCollector
    readonly now?: () => number
    readonly intervalMs?: number
    /** Channel calls one provider may receive per tick. */
    readonly providerCallBudget?: number
    /** Publications one channel read covers per tick. */
    readonly publicationBatchSize?: number
    readonly backoffMs?: number
    readonly onError?: (error: unknown, context: { readonly provider?: string }) => void
}

export interface AnalyticsCollectionReport {
    readonly ranAt: number
    readonly skipped: 'disabled' | null
    readonly consideredProjects: number
    readonly candidates: number
    readonly due: number
    readonly collected: number
    readonly inserted: number
    readonly skippedByChannelOptOut: number
    readonly skippedByBudget: number
    readonly skippedByBackoff: number
    readonly failed: number
    readonly providers: readonly {
        readonly provider: string
        readonly calls: number
        readonly inserted: number
    }[]
}

const dayMs = 24 * 60 * 60 * 1000

export function createAnalyticsCollectionRuntime(options: AnalyticsCollectionRuntimeOptions) {
    const now = options.now ?? Date.now
    const intervalMs = options.intervalMs ?? 5 * 60 * 1000
    const providerCallBudget = options.providerCallBudget ?? 20
    const publicationBatchSize = options.publicationBatchSize ?? 25
    const backoffMs = options.backoffMs ?? 60 * 60 * 1000

    const backoffUntil = new Map<string, number>()
    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<AnalyticsCollectionReport> | undefined
    let started = false

    async function collectOnce(): Promise<AnalyticsCollectionReport> {
        const at = now()
        const setting = await options.settings.read()
        const empty: AnalyticsCollectionReport = {
            ranAt: at,
            skipped: setting.enabled ? null : 'disabled',
            consideredProjects: 0,
            candidates: 0,
            due: 0,
            collected: 0,
            inserted: 0,
            skippedByChannelOptOut: 0,
            skippedByBudget: 0,
            skippedByBackoff: 0,
            failed: 0,
            providers: [],
        }
        if (!setting.enabled) return empty

        const stepsHours =
            setting.stepsHours.length > 0
                ? setting.stepsHours
                : defaultAnalyticsCollectionStepsHours
        const ladderDays = Math.max(1, Math.ceil((stepsHours[stepsHours.length - 1] ?? 720) / 24))
        // One day of slack on top of the last step, so a post that became due while the
        // server was down is still inside the candidate window when it wakes.
        const candidates = await options.insights.listCollectionCandidates({
            from: at - (ladderDays + 1) * dayMs,
            to: at,
        })
        const projects = await options.insights.listCollectionProjects()
        const subjectByProject = new Map(
            projects.map(project => [project.projectId, project.subjectId])
        )

        const channelOptOuts = new Map(
            (await options.settings.listChannels()).map(entry => [entry.channelId, entry.enabled])
        )
        const perProvider = new Map<string, { calls: number; inserted: number }>()
        const perChannel = new Map<string, string[]>()
        let due = 0
        let skippedByChannelOptOut = 0
        let skippedByBackoff = 0

        for (const candidate of candidates) {
            if (candidate.provider === null) continue
            if (!subjectByProject.has(candidate.projectId)) continue
            if (channelOptOuts.get(candidate.channelId) === false) {
                skippedByChannelOptOut += 1
                continue
            }
            const dueAt = analyticsCollectionDueAt({
                publishedAt: candidate.publishedAt,
                lastCollectedAt: candidate.lastCollectedAt,
                now: at,
                stepsHours,
            })
            if (dueAt === null) continue
            // A provider in backoff is not asked at all, so its quota can recover.
            const until = backoffUntil.get(candidate.provider) ?? 0
            if (until > at) {
                skippedByBackoff += 1
                continue
            }
            due += 1
            const key = `${candidate.projectId}:${candidate.channelId}:${candidate.provider}`
            const batch = perChannel.get(key)
            if (batch === undefined) perChannel.set(key, [candidate.publicationId])
            else if (batch.length < publicationBatchSize) batch.push(candidate.publicationId)
        }

        let collected = 0
        let inserted = 0
        let failed = 0
        let skippedByBudget = 0
        for (const [key, publicationIds] of perChannel) {
            const [projectId, channelId, provider] = splitKey(key)
            const subjectId = subjectByProject.get(projectId)
            if (subjectId === undefined) continue
            const usage = perProvider.get(provider) ?? { calls: 0, inserted: 0 }
            if (usage.calls >= providerCallBudget) {
                skippedByBudget += publicationIds.length
                continue
            }
            try {
                const result = await options.collector.collect({
                    projectId,
                    subjectId,
                    channelId,
                    provider,
                    publicationIds,
                })
                usage.calls += 1
                if (result === null) {
                    perProvider.set(provider, usage)
                    continue
                }
                if (result.rateLimited === true) {
                    backoffUntil.set(provider, at + backoffMs)
                }
                collected += 1
                inserted += result.inserted
                usage.inserted += result.inserted
                perProvider.set(provider, usage)
            } catch (error) {
                failed += 1
                usage.calls += 1
                perProvider.set(provider, usage)
                options.onError?.(error, { provider })
            }
        }

        // Forget backoffs that have expired so the map cannot grow without bound.
        for (const [provider, until] of backoffUntil) {
            if (until <= at) backoffUntil.delete(provider)
        }

        return {
            ranAt: at,
            skipped: null,
            consideredProjects: projects.length,
            candidates: candidates.length,
            due,
            collected,
            inserted,
            skippedByChannelOptOut,
            skippedByBudget,
            skippedByBackoff,
            failed,
            providers: [...perProvider.entries()].map(([provider, usage]) => ({
                provider,
                calls: usage.calls,
                inserted: usage.inserted,
            })),
        }
    }

    return {
        /** One pass, awaited; the tests and the CLI call this directly. */
        async runOnce(): Promise<AnalyticsCollectionReport> {
            if (running !== undefined) return running
            running = collectOnce().finally(() => {
                running = undefined
            })
            return running
        },

        /**
         * The plan without calling any provider, for a dry run: what is due now and how many
         * ladder steps each channel still has.
         */
        async plan(): Promise<{
            readonly enabled: boolean
            readonly stepsHours: readonly number[]
            readonly dueByChannel: readonly {
                readonly channelId: string
                readonly provider: string
                readonly due: number
                readonly remainingSteps: number
            }[]
        }> {
            const at = now()
            const setting = await options.settings.read()
            const candidates = await options.insights.listCollectionCandidates({
                from: at - 31 * dayMs,
                to: at,
            })
            const byChannel = new Map<
                string,
                { channelId: string; provider: string; due: number; remainingSteps: number }
            >()
            for (const candidate of candidates) {
                if (candidate.provider === null) continue
                const key = `${candidate.channelId}:${candidate.provider}`
                const entry = byChannel.get(key) ?? {
                    channelId: candidate.channelId,
                    provider: candidate.provider,
                    due: 0,
                    remainingSteps: 0,
                }
                if (
                    analyticsCollectionDueAt({
                        publishedAt: candidate.publishedAt,
                        lastCollectedAt: candidate.lastCollectedAt,
                        now: at,
                        stepsHours: setting.stepsHours,
                    }) !== null
                ) {
                    entry.due += 1
                }
                entry.remainingSteps += remainingAnalyticsCollectionSteps({
                    publishedAt: candidate.publishedAt,
                    lastCollectedAt: candidate.lastCollectedAt,
                    stepsHours: setting.stepsHours,
                })
                byChannel.set(key, entry)
            }
            return {
                enabled: setting.enabled,
                stepsHours: setting.stepsHours,
                dueByChannel: [...byChannel.values()].sort(
                    (left, right) =>
                        right.due - left.due || left.channelId.localeCompare(right.channelId)
                ),
            }
        },

        start() {
            if (started) return
            started = true
            void this.runOnce()
            timer = setInterval(() => {
                if (!started) return
                void this.runOnce()
            }, intervalMs)
            timer.unref?.()
        },

        async stop() {
            started = false
            if (timer !== undefined) clearInterval(timer)
            timer = undefined
            await running
        },
    }
}

function splitKey(key: string): [string, string, string] {
    const separator = key.lastIndexOf(':')
    const channelSeparator = key.lastIndexOf(':', separator - 1)
    return [
        key.slice(0, channelSeparator),
        key.slice(channelSeparator + 1, separator),
        key.slice(separator + 1),
    ]
}

export type AnalyticsCollectionRuntime = ReturnType<typeof createAnalyticsCollectionRuntime>
