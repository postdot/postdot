import { describe, expect, it } from 'bun:test'

import { SessionExpiryGate } from './session-expiry'

function deferred() {
    let resolve: () => void = () => {}
    let reject: (error: Error) => void = () => {}
    const promise = new Promise<void>((yes, no) => {
        resolve = yes
        reject = no
    })
    return { promise, resolve, reject }
}

/**
 * A stand-in for the app teardown: it records what the person would see, so a
 * second run is visible as a second clear and a second storage wipe.
 */
function sessionTeardown() {
    const state = { runs: 0, cleared: 0, storageWipes: 0 }
    const run = async () => {
        state.runs += 1
        state.cleared += 1
        await Promise.resolve()
        state.storageWipes += 1
    }
    return { state, run }
}

describe('SessionExpiryGate', () => {
    it('runs one teardown for the burst of 401s several readers produce', async () => {
        const gate = new SessionExpiryGate()
        const session = sessionTeardown()
        const results = await Promise.all(Array.from({ length: 5 }, () => gate.end(session.run)))
        expect(results).toEqual([true, false, false, false, false])
        expect(session.state.runs).toBe(1)
        expect(session.state.storageWipes).toBe(1)
        expect(gate.isEnded).toBe(true)
    })

    it('answers a later 401 from the ended session instead of tearing down again', async () => {
        const gate = new SessionExpiryGate()
        const session = sessionTeardown()
        await gate.end(session.run)
        await gate.end(session.run)
        expect(session.state.runs).toBe(1)
    })

    it('makes a reader that arrives mid-teardown wait for the same work', async () => {
        const gate = new SessionExpiryGate()
        const pending = deferred()
        let teardowns = 0
        const first = gate.end(async () => {
            teardowns += 1
            await pending.promise
        })
        // A second 401 while the app is still leaving the session.
        let secondSettled = false
        const second = gate.end(async () => {
            teardowns += 1
        })
        void second.then(() => {
            secondSettled = true
        })
        await Promise.resolve()
        expect(secondSettled).toBe(false)
        pending.resolve()
        expect(await first).toBe(true)
        expect(await second).toBe(false)
        expect(teardowns).toBe(1)
    })

    it('starts a new session after a sign-in', async () => {
        const gate = new SessionExpiryGate()
        const session = sessionTeardown()
        await gate.end(session.run)
        gate.reset()
        expect(gate.isEnded).toBe(false)
        expect(await gate.end(session.run)).toBe(true)
        expect(session.state.runs).toBe(2)
    })

    it('keeps the session ended when the teardown itself fails', async () => {
        const gate = new SessionExpiryGate()
        const failure = new Error('secure store unavailable')
        await expect(
            gate.end(async () => {
                throw failure
            })
        ).rejects.toBe(failure)
        expect(gate.isEnded).toBe(true)
        // The person still left the session; a retry must not wipe storage twice.
        let retried = false
        expect(
            await gate.end(async () => {
                retried = true
            })
        ).toBe(false)
        expect(retried).toBe(false)
    })

    it('surfaces the failed teardown to a reader that joins it', async () => {
        const gate = new SessionExpiryGate()
        const failure = new Error('secure store unavailable')
        const first = gate.end(async () => {
            await Promise.resolve()
            throw failure
        })
        const second = gate.end(async () => undefined)
        await expect(first).rejects.toBe(failure)
        expect(await second).toBe(false)
    })
})
