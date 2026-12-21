import type { Publication } from '@/lib/api'

const editablePublicationStates = new Set<Publication['state']>([
    'draft',
    'planned',
    'scheduled',
    'failed',
])

export function canEditPublication(state: Publication['state']): boolean {
    return editablePublicationStates.has(state)
}

export function isManualPublicationDue(
    publication: Pick<Publication, 'deliveryMode' | 'scheduledAt' | 'state'>,
    now = Date.now()
): boolean {
    return (
        publication.deliveryMode === 'manual' &&
        publication.state === 'scheduled' &&
        publication.scheduledAt !== null &&
        publication.scheduledAt <= now
    )
}

/**
 * A scheduled manual publication can be recorded as published at any time, before its
 * time too: people often post by hand ahead of schedule (ISSUE-220).
 */
export function canRecordManualPublication(
    publication: Pick<Publication, 'deliveryMode' | 'state'>
): boolean {
    return publication.deliveryMode === 'manual' && publication.state === 'scheduled'
}

/**
 * A manual destination whose scheduled time has passed with no confirmation yet (issue
 * #646). Postdot cannot know whether the person already published by hand, so the due
 * state says confirmation is pending, never that the post is not live.
 */
export function isConfirmationPending(
    publication: Pick<Publication, 'deliveryMode' | 'scheduledAt' | 'state'>,
    now = Date.now()
): boolean {
    return isManualPublicationDue(publication, now)
}

export interface ManualPublicationTimestamps {
    /** When it was scheduled for, from the original plan. */
    readonly scheduledFor: number | null
    /** When someone marked it published: the click time, not a verified platform time. */
    readonly markedPublishedAt: number | null
}

/**
 * The two times a manual destination carries (issue #646): its original scheduled time,
 * kept on the calendar card it was planned with, and the later moment a person recorded
 * it as published. Automatic destinations publish through the platform, so they return
 * null and keep showing the one moment they went out.
 */
export function manualPublicationTimestamps(
    publication: Pick<Publication, 'deliveryMode' | 'publishedAt' | 'scheduledAt' | 'state'>
): ManualPublicationTimestamps | null {
    if (publication.deliveryMode !== 'manual') return null
    return {
        scheduledFor: publication.scheduledAt,
        markedPublishedAt: publication.state === 'published' ? publication.publishedAt : null,
    }
}

/** Whether both manual times are known and differ, so showing only one would mislead. */
export function showsBothManualTimes(
    timestamps: ManualPublicationTimestamps | null
): timestamps is ManualPublicationTimestamps & {
    readonly scheduledFor: number
    readonly markedPublishedAt: number
} {
    return (
        timestamps !== null &&
        timestamps.scheduledFor !== null &&
        timestamps.markedPublishedAt !== null &&
        timestamps.scheduledFor !== timestamps.markedPublishedAt
    )
}

/**
 * The Overview's Scheduled figure (issue #646): only upcoming scheduled work counts as
 * scheduled. Past-due manual confirmations are counted apart and link to Needs attention,
 * so the figure agrees with the Queue's Scheduled tab, which never lists them.
 */
export function upcomingScheduledCount(summary: {
    readonly scheduled: number
    readonly confirmationPending?: number
}): number {
    return Math.max(0, summary.scheduled - (summary.confirmationPending ?? 0))
}

/**
 * Recording a future-scheduled manual publication as published now is a deliberate
 * override: it needs one confirmation naming the scheduled time (PUB-22). One that is
 * already due publishes straight away, as the queue's due work does.
 */
export function needsManualPublishConfirmation(
    publication: Pick<Publication, 'deliveryMode' | 'scheduledAt' | 'state'>,
    now = Date.now()
): boolean {
    return (
        canRecordManualPublication(publication) &&
        publication.scheduledAt !== null &&
        publication.scheduledAt > now
    )
}
