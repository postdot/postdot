import { describe, expect, it } from 'bun:test'

import type { ReconcileMediaResult } from '@postdot/db'

import { createMediaReconciliationRuntime } from './runtime'

const emptyResult: ReconcileMediaResult = {
    expiredUploads: 0,
    missingObjects: 0,
    deletedAssets: 0,
}

/** Only for the negative checks: a slower machine cannot make "nothing else ran" fail. */
function wait(milliseconds: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, milliseconds))
}

describe('media runtime maintenance', () => {
    it('reconciles periodically, avoids overlapping runs, and stops cleanly', async () => {
        let calls = 0
        const entered = new Map<number, () => void>()
        const releases = new Map<number, () => void>()
        const enteredCall = (call: number): Promise<void> => {
            if (calls >= call) return Promise.resolve()
            return new Promise(resolve => entered.set(call, resolve))
        }
        const releaseCall = (call: number): void => {
            releases.get(call)?.()
        }
        const media = {
            reconcile: () => {
                calls += 1
                entered.get(calls)?.()
                return new Promise<ReconcileMediaResult>(resolve => {
                    releases.set(calls, () => resolve(emptyResult))
                })
            },
        }
        const runtime = createMediaReconciliationRuntime(media, { intervalMs: 5 })

        expect(runtime.state).toBe('idle')
        runtime.start()
        runtime.start()
        expect(runtime.state).toBe('started')

        await enteredCall(1)
        expect(runtime.state).toBe('running')
        // Four intervals pass while the first reconciliation is held open: no overlap.
        await wait(20)
        expect(calls).toBe(1)

        releaseCall(1)
        await enteredCall(2)
        expect(runtime.state).toBe('running')

        releaseCall(2)
        await enteredCall(3)
        expect(runtime.state).toBe('running')

        // Shutdown waits for the reconciliation still in flight.
        const stopping = runtime.stop()
        expect(runtime.state).toBe('stopped')
        releaseCall(3)
        await stopping
        const callsAfterStop = calls
        await wait(15)
        expect(calls).toBe(callsAfterStop)
    })

    it('waits for an in-flight reconciliation before completing shutdown', async () => {
        let calls = 0
        let release: (() => void) | undefined
        let reconciliationStarted: (() => void) | undefined
        const started = new Promise<void>(resolve => {
            reconciliationStarted = resolve
        })
        const runtime = createMediaReconciliationRuntime(
            {
                reconcile: () => {
                    calls += 1
                    reconciliationStarted?.()
                    return new Promise<ReconcileMediaResult>(resolve => {
                        release = () =>
                            resolve({ expiredUploads: 0, missingObjects: 0, deletedAssets: 0 })
                    })
                },
            },
            { intervalMs: 5 }
        )

        runtime.start()
        await started

        let stopped = false
        const shutdown = runtime.stop().then(() => {
            stopped = true
        })

        await Promise.resolve()
        expect(stopped).toBe(false)
        expect(runtime.state).toBe('stopped')
        expect(calls).toBe(1)

        release?.()
        await shutdown

        expect(stopped).toBe(true)
        expect(runtime.state).toBe('stopped')
    })

    it('marks failed reconciliation and can recover when restarted', async () => {
        let calls = 0
        const failure = new Error('storage unavailable')
        const errors: unknown[] = []
        const failed = Promise.withResolvers<void>()
        const retryEntered = Promise.withResolvers<void>()
        const retryRelease = Promise.withResolvers<void>()
        const runtime = createMediaReconciliationRuntime(
            {
                reconcile: async () => {
                    calls += 1
                    if (calls === 1) throw failure
                    retryEntered.resolve()
                    await retryRelease.promise
                    return emptyResult
                },
            },
            {
                intervalMs: 5,
                onError: error => {
                    errors.push(error)
                    failed.resolve()
                },
            }
        )

        runtime.start()
        await failed.promise
        expect(runtime.state).toBe('failed')
        expect(errors).toEqual([failure])

        await runtime.stop()
        runtime.start()
        expect(runtime.state).toBe('recovering')

        // The retry succeeds, which clears the recovery requirement while it is still running.
        await retryEntered.promise
        const stopping = runtime.stop()
        retryRelease.resolve()
        await stopping

        runtime.start()
        expect(runtime.state).toBe('started')
        expect(calls).toBe(2)

        await runtime.stop()
    })

    it('rejects an invalid reconciliation interval', () => {
        expect(() =>
            createMediaReconciliationRuntime(
                {
                    reconcile: async () => ({
                        expiredUploads: 0,
                        missingObjects: 0,
                        deletedAssets: 0,
                    }),
                },
                { intervalMs: 0 }
            )
        ).toThrow('Media reconciliation interval')
    })
})
