import { describe, expect, test } from 'bun:test'

import type { ExternalEffectOutcome } from '@postdot/core'

import { classifyPublicationHealth, recordPublicationHealth } from './publication-health'

const active = { state: 'active', updatedAt: 100, revision: 3 }
const marked = { state: 'reconnect_required', updatedAt: 200, revision: 4 }
// Same millisecond, next revision: only the revision tells the grant changed.
const renewed = { state: 'active', updatedAt: 100, revision: 4 }

function classify(
    outcome: ExternalEffectOutcome,
    before: { state: string; updatedAt: number; revision: number } | null = active,
    after: { state: string; updatedAt: number; revision: number } | null = active
): ReturnType<typeof classifyPublicationHealth> {
    return classifyPublicationHealth({ outcome, credentialBefore: before, credentialAfter: after })
}

describe('publication health classification', () => {
    test('a published or checkpointed publication proves the grant works', () => {
        expect(classify({ type: 'published', externalId: 'post-1' })).toEqual({ kind: 'success' })
        expect(
            classify({
                type: 'checkpointed_failure',
                effectOccurred: true,
                retryable: true,
                confirmedMessageCount: 1,
                errorMessage: 'later message failed',
            })
        ).toEqual({ kind: 'success' })
    })

    test('a retryable failure is a connection failure only when the credential did not change', () => {
        const outcome: ExternalEffectOutcome = {
            type: 'retryable_failure',
            effectOccurred: false,
            errorMessage: 'The platform could not be reached; retry is safe',
        }
        expect(classify(outcome)).toMatchObject({ kind: 'failure', reason: 'unavailable' })
        // The grant was renewed or replaced during the execution: the failure belongs to the
        // old grant and must not be recorded against the stored one.
        expect(classify(outcome, active, renewed)).toBeNull()
        expect(classify(outcome, active, null)).toBeNull()
        expect(classify(outcome, null, active)).toBeNull()
    })

    test('a permanent failure is content rejection unless the credential was just rejected', () => {
        const outcome: ExternalEffectOutcome = {
            type: 'permanent_failure',
            effectOccurred: false,
            errorMessage: 'The post text contains characters that are not allowed',
        }
        expect(classify(outcome)).toBeNull()
        expect(classify(outcome, active, marked)).toMatchObject({
            kind: 'failure',
            reason: 'unauthorized',
        })
        // Already rejected before this execution: not this publication's observation.
        expect(classify(outcome, marked, marked)).toBeNull()
    })

    test('deferred and ambiguous outcomes prove nothing about the connection', () => {
        expect(
            classify({
                type: 'deferred',
                effectOccurred: false,
                errorMessage: 'still processing',
                resumeAfterMs: 30_000,
            })
        ).toBeNull()
        expect(
            classify({ type: 'ambiguous', errorMessage: 'outcome unknown' }, active, marked)
        ).toBeNull()
    })

    test('recording is best-effort and never leaks the provider error text', async () => {
        const calls: {
            reason?: string
            detail?: string | null
            expectedRevision?: number | null
        }[] = []
        const store = {
            async recordConnectionSuccess() {
                return true
            },
            async recordConnectionFailure(input: {
                reason: string
                detail: string | null
                expectedRevision?: number | null
            }) {
                calls.push(input)
                throw new Error('health write failed')
            },
        }
        // The provider text carries a token-shaped secret; the health detail must not.
        await expect(
            recordPublicationHealth({
                store,
                credentialId: 'credential-1',
                at: 300,
                outcome: {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    errorMessage: 'gateway refused token THQ-secret-value',
                },
                credentialBefore: active,
                credentialAfter: active,
            })
        ).resolves.toBeUndefined()
        expect(calls).toHaveLength(1)
        expect(calls[0]?.reason).toBe('unavailable')
        // The write is guarded by the revision observed after the effect.
        expect(calls[0]?.expectedRevision).toBe(active.revision)
        expect(calls[0]?.detail).not.toContain('THQ-secret-value')
    })
})
