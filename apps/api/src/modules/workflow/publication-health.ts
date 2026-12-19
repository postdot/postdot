import type { ExternalEffectOutcome } from '@postdot/core'
import type { ConnectionHealthStore } from '@postdot/db'

/**
 * What one finished publication proved about its connection, in health terms.
 *
 * The publication outcome already carries the distinction that matters: providers return
 * `permanent_failure` for content the platform refused (invalid text, media rules, scope
 * checks), and `retryable_failure` for a call that could not complete (the platform or the
 * network did not answer). Only the second is a connection observation. A rejected
 * credential is the one permanent case that does speak about the connection, and it is
 * recognised structurally rather than by message text: the worker marked the credential
 * `reconnect_required` during this execution, moving it from the `active` state the
 * execution started with.
 *
 * Recording is best-effort observation only. It runs after the outcome is decided, it never
 * changes that outcome, and a failed health write is swallowed: publication idempotency is
 * fenced by the executor's claim, and a health row must never become a second way to lose or
 * repeat an external effect. Details are fixed strings, never the provider's error text, so
 * nothing a platform echoes can leak into the health record.
 */

type CredentialObservation = {
    readonly state: string
    readonly updatedAt: number
    /** The credential revision the observation was read at; health writes guard on it. */
    readonly revision: number
} | null

export type PublicationHealthObservation =
    | { readonly kind: 'success' }
    | {
          readonly kind: 'failure'
          readonly reason: 'unauthorized' | 'unavailable'
          readonly detail: string
      }
    | null

export function classifyPublicationHealth(input: {
    readonly outcome: ExternalEffectOutcome
    readonly credentialBefore: CredentialObservation
    readonly credentialAfter: CredentialObservation
}): PublicationHealthObservation {
    const { outcome, credentialBefore, credentialAfter } = input
    if (outcome.type === 'published' || outcome.type === 'checkpointed_failure') {
        // The platform accepted the publication (or part of a thread): the grant works.
        return { kind: 'success' }
    }
    if (outcome.type === 'retryable_failure') {
        // Transient by the provider's own contract. If the credential changed during the
        // execution (a renewal, a reconnect, a marking), the failure belongs to the grant
        // that produced it, not to the one now stored, so it is not recorded.
        // Revision equality is the unchanged test: every credential mutation (renewal,
        // reconnect, mark, revoke) commits a new revision, where updatedAt alone could
        // tie within one millisecond.
        const unchanged =
            credentialBefore !== null &&
            credentialAfter !== null &&
            credentialAfter.revision === credentialBefore.revision &&
            credentialAfter.state === credentialBefore.state
        if (!unchanged) return null
        return {
            kind: 'failure',
            reason: 'unavailable',
            detail: 'The platform could not be reached during publication',
        }
    }
    if (outcome.type === 'permanent_failure') {
        const rejectedDuringExecution =
            credentialBefore?.state === 'active' && credentialAfter?.state === 'reconnect_required'
        if (!rejectedDuringExecution) return null
        return {
            kind: 'failure',
            reason: 'unauthorized',
            detail: 'The platform rejected the credential during publication',
        }
    }
    // Deferred continuations poll a processing job and record their terminal outcome later;
    // an ambiguous outcome proves nothing about the connection either way.
    return null
}

export async function recordPublicationHealth(input: {
    readonly store: Pick<
        ConnectionHealthStore,
        'recordConnectionSuccess' | 'recordConnectionFailure'
    >
    readonly credentialId: string
    readonly at: number
    readonly outcome: ExternalEffectOutcome
    readonly credentialBefore: CredentialObservation
    readonly credentialAfter: CredentialObservation
}): Promise<void> {
    const observation = classifyPublicationHealth(input)
    if (observation === null) return
    // Guard by the revision observed after the effect: if a reconnect or renewal commits
    // after that read, the write is skipped instead of recording this outcome against a
    // grant it never proved anything about.
    const expectedRevision = input.credentialAfter?.revision
    try {
        if (observation.kind === 'success') {
            await input.store.recordConnectionSuccess({
                credentialId: input.credentialId,
                at: input.at,
                quota: null,
                expectedRevision,
            })
        } else {
            // retryAfter stays undefined: a publication observes the connection but must not
            // reschedule the maintenance job's renewal clock.
            await input.store.recordConnectionFailure({
                credentialId: input.credentialId,
                at: input.at,
                reason: observation.reason,
                detail: observation.detail,
                expectedRevision,
            })
        }
    } catch {
        // Observation is best-effort; the publication outcome stands regardless.
    }
}
