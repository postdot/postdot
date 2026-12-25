import type { PublicationState } from './model'
import type { PublicationRemoteRemoval } from './remote-removal'

export type PostActionRole = 'owner' | 'editor' | 'viewer'

/** Whether a project role can write posts and publications. */
export function canEditProjectRole(role: PostActionRole | null | undefined): boolean {
    return role === 'owner' || role === 'editor'
}

export interface PostDeletionAssessment<T extends { readonly state: PublicationState }> {
    readonly sending: readonly T[]
    readonly needsAnswer: readonly T[]
    readonly scheduled: readonly T[]
    readonly published: readonly T[]
}

/** What deleting a post would affect, read from all of its channels (ADR-107). */
export function assessPostDeletion<T extends { readonly state: PublicationState }>(
    channels: readonly T[]
): PostDeletionAssessment<T> {
    const byState = (states: readonly PublicationState[]) =>
        channels.filter(item => states.includes(item.state))
    return {
        sending: byState(['publishing']),
        needsAnswer: byState(['ambiguous']),
        // What the server cancels with the post, a time still to confirm included.
        scheduled: byState(['planned', 'scheduled', 'ready']),
        published: byState(['published']),
    }
}

export type PostDeletionRefusal = 'sending' | 'needs_answer' | 'published_forbidden' | null

/** Why moving a post to the trash is refused right now, or null when allowed. */
export function postDeletionRefusal(
    assessment: PostDeletionAssessment<{ readonly state: PublicationState }>,
    canRemovePublished: boolean
): PostDeletionRefusal {
    if (assessment.sending.length > 0) return 'sending'
    if (assessment.needsAnswer.length > 0) return 'needs_answer'
    if (assessment.published.length > 0 && !canRemovePublished) return 'published_forbidden'
    return null
}

/** States a publication can be shared for external client review in. */
export const REVIEW_LINK_ELIGIBLE_STATES = [
    'draft',
    'planned',
    'scheduled',
    'ready',
    'failed',
] as const

const reviewLinkEligibleSet: ReadonlySet<PublicationState> = new Set(REVIEW_LINK_ELIGIBLE_STATES)

/** Whether a publication in this state can be shared via a client review link. */
export function canSharePublicationForReview(state: PublicationState): boolean {
    return reviewLinkEligibleSet.has(state)
}

/** A remote removal claim outlives this lease only when the server stopped mid-removal. */
export const REMOTE_REMOVAL_STALE_AFTER_MS = 2 * 60_000

/** True while a platform removal attempt still holds a fresh execution lease. */
export function isRemoteRemovalRunning(
    remoteRemoval: Pick<PublicationRemoteRemoval, 'state' | 'requestedAt'> | null | undefined,
    now: number = Date.now()
): boolean {
    return (
        remoteRemoval?.state === 'running' &&
        remoteRemoval.requestedAt !== null &&
        now - remoteRemoval.requestedAt < REMOTE_REMOVAL_STALE_AFTER_MS
    )
}
