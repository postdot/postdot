import type { QueuePublication } from '../../lib/queue'
import {
    publicationCardText,
    publicationThumbnail,
    type PublicationCardText,
    type PublicationThumbnail,
} from '../queue/publication-card'

/**
 * Presentation decisions for one approval card, kept free of React Native
 * so the title split, thumbnail choice and media count stay unit-testable.
 * An approval request carries no post text of its own; everything the card
 * shows beyond the proposed time comes from the linked publication, which
 * may be missing when the queue page has not delivered it yet.
 */

export interface ApprovalCardText extends PublicationCardText {}

/** The card body split for the linked publication, empty when it is missing. */
export function approvalCardText(publication: QueuePublication | undefined): ApprovalCardText {
    if (publication === undefined) return { title: null, excerpt: null }
    return publicationCardText(publication)
}

/** The first attachment the card may preview, or null without one. */
export function approvalThumbnail(
    publication: QueuePublication | undefined
): PublicationThumbnail | null {
    if (publication === undefined) return null
    return publicationThumbnail(publication)
}

/** Whether a card pools as a media card in the virtualized list. */
export function hasApprovalThumbnail(publication: QueuePublication | undefined): boolean {
    return approvalThumbnail(publication) !== null
}

/**
 * Attachment count for the media row. Trusts `mediaCount` when the summary
 * carries it and falls back to the asset list, matching the queue cards.
 */
export function approvalMediaCount(publication: QueuePublication | undefined): number {
    if (publication === undefined) return 0
    return publication.mediaCount > 0 ? publication.mediaCount : publication.mediaAssetIds.length
}

/** The publication a tap on the card body inspects, when one is known. */
export function approvalInspectorTarget(
    publication: QueuePublication | undefined
): QueuePublication | null {
    return publication ?? null
}

/**
 * Whether the time a request proposes has already gone by. Approving then
 * would fail on the server, so the card says so and offers a new time
 * instead of an action that cannot succeed (SPEC-010 JRN-01).
 */
export function approvalTimePassed(proposedScheduledAt: number, now: number = Date.now()): boolean {
    return proposedScheduledAt <= now
}

/**
 * The instant a new-time picker opens on: the proposed time while it is
 * still ahead, else the next whole hour. Never a bare "now", which would be
 * in the past by the time the person confirms it.
 */
export function approvalNewTimeSeed(proposedScheduledAt: number, now: number = Date.now()): number {
    if (!approvalTimePassed(proposedScheduledAt, now)) return proposedScheduledAt
    return Math.ceil((now + 3_600_000) / 60_000) * 60_000
}
