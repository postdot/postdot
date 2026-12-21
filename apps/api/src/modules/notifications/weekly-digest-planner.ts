import {
    NextEventScheduler,
    nextWeeklyDigestInstant,
    weeklyDigestPayload,
    weeklyDigestWeekStart,
    type WeeklyDigestSchedule,
} from '@postdot/core'
import type { WeeklyDigestStore } from '@postdot/db'

/**
 * The digest planner: it wakes at the next instant any member's schedule fires, builds that
 * member's week for every project they can read, and hands each configured channel one row of the
 * digest outbox. Planning is idempotent — the outbox's week key refuses a second row for the same
 * member, channel, project and week — so a restart, a retried plan and a second instance all
 * converge on one delivery.
 */

const dayMs = 24 * 60 * 60 * 1000
const maximumPlanWindowMs = 8 * dayMs

export interface WeeklyDigestPlannerOptions {
    readonly store: WeeklyDigestStore
    readonly now?: () => number
    /** Called after a plan inserted rows, so the delivery loop can pick them up. */
    readonly onPlanned?: () => void
    readonly onError?: (error: unknown) => void
}

export interface WeeklyDigestPlanner {
    readonly start: () => Promise<void>
    readonly stop: () => Promise<void>
    readonly replan: () => Promise<void>
    readonly planDue: () => Promise<number>
    readonly getNextPlanAt: () => Promise<number | null>
}

/**
 * The most recent instant a schedule fired at or before `at`.
 *
 * A member whose digest was due while the process was down still gets that week exactly once, and
 * an instant that never existed (a wall clock a spring change skipped) is resolved by the shared
 * daylight-saving helper.
 */
export function previousWeeklyDigestInstant(
    at: number,
    schedule: WeeklyDigestSchedule
): number | null {
    let candidate = nextWeeklyDigestInstant(at - maximumPlanWindowMs, schedule)
    let latest: number | null = null
    while (candidate <= at) {
        latest = candidate
        const next = nextWeeklyDigestInstant(candidate, schedule)
        if (next <= candidate) break
        candidate = next
    }
    return latest
}

export function createWeeklyDigestPlanner(
    options: WeeklyDigestPlannerOptions
): WeeklyDigestPlanner {
    const now = options.now ?? Date.now

    async function getNextPlanAt(): Promise<number | null> {
        return options.store.getNextDigestAt(now())
    }

    /** Plans every subscriber whose schedule fired at or before now; returns how many were due. */
    async function planDue(): Promise<number> {
        const at = now()
        let planned = 0
        for (const subscriber of await options.store.listSubscribers()) {
            const instant = previousWeeklyDigestInstant(at, subscriber.schedule)
            if (instant === null) continue
            const weekStart = weeklyDigestWeekStart(instant, subscriber.schedule.timeZone)
            const projects = await options.store.listReadableProjects(subscriber.userId)
            for (const project of projects) {
                const snapshot = await options.store.readSnapshot({
                    projectId: project.projectId,
                    userId: subscriber.userId,
                    at: instant,
                    timeZone: subscriber.schedule.timeZone,
                })
                if (snapshot === null) continue
                const payload = JSON.stringify(
                    weeklyDigestPayload(snapshot, subscriber.schedule.timeZone)
                )
                for (const channel of subscriber.channels) {
                    const enqueued = await options.store.enqueue({
                        userId: subscriber.userId,
                        channel: channel.channel,
                        projectId: project.projectId,
                        weekStart,
                        configuration: channel.configuration,
                        secretId: channel.secretId,
                        payload,
                        now: at,
                    })
                    if (enqueued !== null) planned += 1
                }
            }
        }
        if (planned > 0) options.onPlanned?.()
        return planned
    }

    const scheduler = new NextEventScheduler({
        getNextEventAt: getNextPlanAt,
        async processDueEvents() {
            await planDue()
        },
        onError: error => {
            console.error('[postdot-weekly-digest] planning failed')
            try {
                options.onError?.(error)
            } catch {
                // Error reporting must not break the planner.
            }
        },
    })

    return {
        // Startup supervision retries after a partial failure; never restart.
        start: () => (scheduler.state === 'idle' ? scheduler.start() : Promise.resolve()),
        stop: () => scheduler.stop(),
        replan: () =>
            scheduler.state === 'started' || scheduler.state === 'running'
                ? scheduler.replan()
                : Promise.resolve(),
        planDue,
        getNextPlanAt,
    }
}
