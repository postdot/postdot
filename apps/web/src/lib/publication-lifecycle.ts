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
