import {
    NextEventScheduler,
    createExponentialRetryPolicy,
    processNextExternalEffect,
} from '@postdot/core'
import type { PersonalNotificationStore, WeeklyDigestStore } from '@postdot/db'

import type { PersonalNotificationSender } from './personal-sender'
import { createNotificationProjectionRuntime } from './runtime'
import { createWeeklyDigestPlanner } from './weekly-digest-planner'

export function createPersonalNotificationRuntime(options: {
    store: PersonalNotificationStore
    sender: PersonalNotificationSender
    /** The weekly digest planner and outbox; absent means this installation offers no digest. */
    digest?: {
        store: WeeklyDigestStore
        now?: () => number
    }
    onError?: (error: unknown) => void
}) {
    const { store, sender } = options
    const scheduler = new NextEventScheduler({
        getNextEventAt: () => store.getNextAttemptAt(),
        onError: error => {
            console.error('[postdot-personal-notifications] delivery scheduler failed')
            try {
                options.onError?.(error)
            } catch {
                // Error reporting must not break the scheduler.
            }
        },
        async processDueEvents() {
            for (let count = 0; count < 100; count++) {
                const result = await processNextExternalEffect({
                    store,
                    actorId: 'personal-notification-worker',
                    leaseDuration: 120_000,
                    createClaimToken: () => crypto.randomUUID(),
                    retryPolicy: createExponentialRetryPolicy({
                        maxAttempts: 3,
                        initialDelay: 60_000,
                        maximumDelay: 300_000,
                    }),
                    performExternalEffect: delivery => sender.deliver(delivery),
                })
                if (result.outcome === 'idle') break
            }
        },
    })
    /**
     * The digest outbox drains through the same worker function and the same sender as every other
     * personal alert: one retry policy, one lease fence, one set of channel adapters.
     */
    const digestScheduler =
        options.digest === undefined
            ? undefined
            : new NextEventScheduler({
                  getNextEventAt: () => options.digest!.store.getNextAttemptAt(),
                  onError: error => {
                      console.error('[postdot-weekly-digest] delivery scheduler failed')
                      try {
                          options.onError?.(error)
                      } catch {
                          // Error reporting must not break the scheduler.
                      }
                  },
                  async processDueEvents() {
                      for (let count = 0; count < 100; count++) {
                          const result = await processNextExternalEffect({
                              store: options.digest!.store,
                              actorId: 'weekly-digest-worker',
                              leaseDuration: 120_000,
                              createClaimToken: () => crypto.randomUUID(),
                              retryPolicy: createExponentialRetryPolicy({
                                  maxAttempts: 3,
                                  initialDelay: 60_000,
                                  maximumDelay: 300_000,
                              }),
                              performExternalEffect: delivery => sender.deliver(delivery),
                          })
                          if (result.outcome === 'idle') break
                      }
                  },
              })
    const planner =
        options.digest === undefined
            ? undefined
            : createWeeklyDigestPlanner({
                  store: options.digest.store,
                  ...(options.digest.now === undefined ? {} : { now: options.digest.now }),
                  // A plan that inserted rows wakes the delivery loop rather than waiting for the
                  // scheduler's own next tick.
                  onPlanned: () => void digestScheduler?.replan(),
                  onError: error => {
                      console.error('[postdot-weekly-digest] planning failed')
                      try {
                          options.onError?.(error)
                      } catch {
                          // Error reporting must not break the planner.
                      }
                  },
              })
    const projection = createNotificationProjectionRuntime(
        {
            listProjectIds: () => store.listProjectIds(),
            async project(projectId) {
                const result = await store.project(projectId)
                if (scheduler.state === 'started') await scheduler.replan()
                return result
            },
        },
        {
            onError: error => {
                console.error('[postdot-personal-notifications] projection failed')
                try {
                    options.onError?.(error)
                } catch {
                    // Error reporting must not break projection recovery.
                }
            },
        }
    )
    return {
        async start() {
            await store.recoverExpiredClaims(Date.now())
            await options.digest?.store.recoverExpiredClaims(Date.now())
            // A startup retry after a partial failure must not restart schedulers.
            if (scheduler.state === 'idle') await scheduler.start()
            if (digestScheduler !== undefined && digestScheduler.state === 'idle')
                await digestScheduler.start()
            await planner?.start()
            await projection.start()
        },
        runProjects: projection.runProjects,
        runNow: projection.runNow,
        async planDigestNow() {
            return planner?.planDue() ?? 0
        },
        async replan() {
            if (scheduler.state === 'started' || scheduler.state === 'running')
                await scheduler.replan()
            if (digestScheduler?.state === 'started' || digestScheduler?.state === 'running')
                await digestScheduler.replan()
            if (planner !== undefined) await planner.replan()
        },
        async stop() {
            await planner?.stop()
            await digestScheduler?.stop()
            await projection.stop()
            await scheduler.stop()
        },
    }
}
