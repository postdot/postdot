import { NextEventScheduler, type SchedulerTimers } from '@postdot/core'
import type { ReadConfirmedPublicationReceipt } from '@postdot/db'

/**
 * Provider-neutral post-publish processing hook for providers whose uploads
 * continue processing after delivery or can recover confirmed receipts from a
 * durable checkpoint.
 */
export interface PostPublishCheck {
    readonly kind: string
    readonly readConfirmedReceipt?: ReadConfirmedPublicationReceipt
    getNextEventAt(): Promise<number | null>
    processDueEvent(): Promise<boolean>
}

export type PostPublishCheckFactory<Context> = (context: Context) => readonly PostPublishCheck[]

export function composeConfirmedReceiptReader(
    checks: readonly PostPublishCheck[]
): ReadConfirmedPublicationReceipt | undefined {
    const readers = checks
        .map(check => check.readConfirmedReceipt)
        .filter((reader): reader is ReadConfirmedPublicationReceipt => reader !== undefined)
    if (readers.length === 0) return undefined
    return async (projectId, jobId) => {
        for (const read of readers) {
            const receipt = await read(projectId, jobId)
            if (receipt) return receipt
        }
        return null
    }
}

export function createPostPublishCheckSchedulers(
    checks: readonly PostPublishCheck[],
    options: {
        readonly pollIntervalMs?: number
        readonly retryDelayMs?: number
        readonly now?: () => number
        readonly timers?: SchedulerTimers
        readonly onError?: (kind: string, error: unknown) => void
    } = {}
): readonly NextEventScheduler[] {
    const pollIntervalMs = options.pollIntervalMs ?? 30_000
    const retryDelayMs = options.retryDelayMs ?? 30_000
    const now = options.now ?? Date.now
    return checks.map(check => {
        let pollAt = now() + pollIntervalMs
        return new NextEventScheduler({
            // Poll for newly published receipts even if there was no pending check at startup.
            getNextEventAt: async () => Math.min((await check.getNextEventAt()) ?? pollAt, pollAt),
            processDueEvents: async () => {
                pollAt = now() + pollIntervalMs
                await check.processDueEvent()
            },
            retryDelay: () => retryDelayMs,
            onError: error => {
                if (options.onError) {
                    options.onError(check.kind, error)
                    return
                }
                console.error('[postdot-workflow] post-publish check failed', check.kind, error)
            },
            clock: { now },
            timers: options.timers,
        })
    })
}
