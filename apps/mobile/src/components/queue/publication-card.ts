import {
    mediaThumbnailSource,
    type MediaThumbnailSource,
    type MobileCredentials,
} from '../../lib/api'
import type { MessageKey } from '../../lib/i18n'
import { needsAttention, type QueuePublication } from '../../lib/queue'
import { SHOWCASE_ENABLED } from '../../lib/showcase'

/**
 * Presentation decisions for one queue card, kept free of React Native so
 * the pill, the headline split and the thumbnail choice stay unit-testable.
 */

export type PublicationPillTone = 'failed' | 'attention' | 'draft' | 'queued'

export interface PublicationPill {
    readonly labelKey: MessageKey
    readonly tone: PublicationPillTone
}

/**
 * The compact status pill a card shows when it is relevant. Failures and
 * work waiting on a person win over the plain lifecycle word; published
 * work carries no pill because its section and time already say so.
 */
export function publicationPill(
    item: QueuePublication,
    now: number = Date.now()
): PublicationPill | null {
    if (item.state === 'failed') return { labelKey: 'state_failed', tone: 'failed' }
    if (item.state === 'ambiguous') return { labelKey: 'state_ambiguous', tone: 'failed' }
    if (
        item.draftReviewState === 'review_required' &&
        item.state !== 'published' &&
        item.state !== 'cancelled'
    ) {
        return { labelKey: 'review_required', tone: 'attention' }
    }
    if (
        item.deliveryMode === 'manual' &&
        item.state === 'scheduled' &&
        item.scheduledAt !== null &&
        item.scheduledAt <= now
    ) {
        return { labelKey: 'queue_manual_due', tone: 'attention' }
    }
    if (item.state === 'draft') return { labelKey: 'state_draft', tone: 'draft' }
    if (item.state === 'ready') return { labelKey: 'state_ready', tone: 'queued' }
    if (item.state === 'publishing') return { labelKey: 'state_publishing', tone: 'queued' }
    if (item.state === 'scheduled') return { labelKey: 'state_scheduled', tone: 'queued' }
    return null
}

/** True when the shared attention grouping would file this row under Needs attention. */
export function isAttentionItem(item: QueuePublication, now: number = Date.now()): boolean {
    return needsAttention(item, now)
}

function trimmed(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const text = value.trim()
    return text.length > 0 ? text : null
}

export interface PublicationCardText {
    readonly title: string | null
    readonly excerpt: string | null
}

/**
 * The card body split: a real post title headlines the card, and the source
 * excerpt explains it. Without a title the excerpt carries the card alone,
 * so the same text never renders twice.
 */
export function publicationCardText(item: QueuePublication): PublicationCardText {
    const title = trimmed(item.postTitle)
    const excerpt = trimmed(item.sourceExcerpt)
    if (title !== null) return { title, excerpt: excerpt === title ? null : excerpt }
    return { title: null, excerpt }
}

export interface PublicationThumbnail {
    readonly assetId: string
    /** Additional attachments beyond the first, for the +N badge. */
    readonly extraCount: number
}

/**
 * The first attachment a card may preview, plus how many more sit behind
 * it. The count trusts `mediaCount` when the summary carries it and falls
 * back to the asset list, so the badge never shows fewer than the server count.
 */
export function publicationThumbnail(item: QueuePublication): PublicationThumbnail | null {
    const assetId = item.mediaAssetIds[0]
    if (assetId === undefined || assetId.length === 0) return null
    const count = item.mediaCount > 0 ? item.mediaCount : item.mediaAssetIds.length
    return { assetId, extraCount: Math.max(0, count - 1) }
}

/** Whether a card pools as a media card in the virtualized list. */
export function hasCardThumbnail(item: QueuePublication): boolean {
    return publicationThumbnail(item) !== null
}

/**
 * Image source for the card thumbnail. Live builds load the authenticated
 * thumbnail variant; showcase builds have no server behind them, so they
 * use a deterministic sample image keyed by the asset id instead of a
 * broken frame.
 */
export function cardThumbnailSource(
    item: QueuePublication,
    serverUrl: string,
    credentials: MobileCredentials,
    projectId: string
): MediaThumbnailSource | null {
    const thumbnail = publicationThumbnail(item)
    if (thumbnail === null) return null
    if (SHOWCASE_ENABLED) {
        return {
            uri: `https://picsum.photos/seed/postdot-${encodeURIComponent(thumbnail.assetId)}/320/320`,
            headers: {},
        }
    }
    return mediaThumbnailSource(serverUrl, credentials, projectId, thumbnail.assetId)
}
