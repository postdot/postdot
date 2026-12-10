import type { AssistantDueRunReason, AssistantDueRunState } from '@postdot/db'

/** A claim is retried this many times before a person has to look at it. */
export const assistantDueMaxAttempts = 3

export type AssistantDueRecoveryDecision =
    | { readonly kind: 'resume' }
    | { readonly kind: 'completed' }
    | { readonly kind: 'needs_attention'; readonly reason: AssistantDueRunReason }

export type AssistantDueSettlement =
    | { readonly kind: 'completed' }
    | { readonly kind: 'needs_attention'; readonly reason: AssistantDueRunReason }
    | { readonly kind: 'failed'; readonly reason: AssistantDueRunReason }

/**
 * What happens to a run whose lease expired: the server that claimed it stopped.
 *
 * The invariant this encodes: only a `claiming` run is retried automatically.
 * Its conversation id is fixed and its creation is an upsert, so resuming it
 * cannot create a second conversation or a second run. Once the assistant turn
 * was admitted (`running`), a restart is never retried automatically: the durable
 * harness would resume model and browser work against a browser session that did
 * not survive, and the destination site may already have received a click,
 * submit or upload. The publication stays scheduled, so Studio still shows it,
 * and the run becomes `needs_attention` for a person to verify, record or
 * reschedule. A run that never recorded a side-effecting browser action still
 * says so through its reason, so the person knows how much to trust the site.
 */
export function decideStaleDueRun(input: {
    readonly state: Extract<AssistantDueRunState, 'claiming' | 'running'>
    /** Attempts already spent, including the initial claim. */
    readonly attempts: number
    /** When the first side-effecting browser action was handed to the sidecar. */
    readonly submitStartedAt: number | null
    /** Whether the publication still needs this exact run. */
    readonly stillDue: boolean
    readonly maxAttempts?: number
}): AssistantDueRecoveryDecision {
    if (!input.stillDue) return { kind: 'completed' }
    if (input.submitStartedAt !== null)
        return { kind: 'needs_attention', reason: 'submit_uncertain' }
    if (input.state === 'running') return { kind: 'needs_attention', reason: 'run_interrupted' }
    if (input.attempts >= (input.maxAttempts ?? assistantDueMaxAttempts))
        return { kind: 'needs_attention', reason: 'attempts_exhausted' }
    return { kind: 'resume' }
}

/**
 * What a run becomes when its admitted turn settled in a live process.
 *
 * `active` is false when the publication was recorded, cancelled, rescheduled,
 * reassigned, or stopped needing a manual run, so the run has nothing left to do.
 * A settled turn that never reached a side-effecting browser action did not
 * publish and names the publication in Studio for a person to retry.
 */
export function decideSettledDueRun(input: {
    readonly active: boolean
    readonly submitStartedAt: number | null
    readonly status: 'done' | 'unanswered'
    /** The project browser was signed out, so no site action was attempted. */
    readonly browserSignedOut?: boolean
}): AssistantDueSettlement {
    if (!input.active) return { kind: 'completed' }
    if (input.submitStartedAt !== null)
        return { kind: 'needs_attention', reason: 'submit_uncertain' }
    if (input.browserSignedOut === true)
        return { kind: 'needs_attention', reason: 'browser_signed_out' }
    return {
        kind: 'failed',
        reason: input.status === 'unanswered' ? 'stopped' : 'not_published',
    }
}
