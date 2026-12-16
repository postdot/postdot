import {
    NextEventScheduler,
    createExponentialRetryPolicy,
    processNextExternalEffect,
} from '@postdot/core'
import type { PersonalNotificationStore } from '@postdot/db'

import type { PersonalNotificationSender } from './personal-sender'
import { createNotificationProjectionRuntime } from './runtime'

export function createPersonalNotificationRuntime(options: {
    store: PersonalNotificationStore
    sender: PersonalNotificationSender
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
            await scheduler.start()
            await projection.start()
        },
        runProjects: projection.runProjects,
        runNow: projection.runNow,
        async replan() {
            if (scheduler.state === 'started' || scheduler.state === 'running')
                await scheduler.replan()
        },
        async stop() {
            await projection.stop()
            await scheduler.stop()
        },
    }
}
