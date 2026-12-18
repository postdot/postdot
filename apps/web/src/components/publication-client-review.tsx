import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { CheckIcon } from '@solar-icons/react/linear/check'

import type { PublicationClientReview as ClientReview } from '@/lib/api'
import { formatProjectDate } from '@/lib/date-time'
import * as m from '@/paraglide/messages.js'

/**
 * What a reviewer outside the project decided, quiet enough to sit beside the
 * work it is about: one muted line under a destination, one small mark in a
 * queue row.
 *
 * A client decision is feedback on the post, not a team approval, so it never
 * takes the weight of a status pill: no fill, no colour, no icon in the line.
 * The comment somebody left is the part an editor needs, so a long one is cut
 * at {@link commentPreviewLength} and the whole text is a disclosure away.
 */

const commentPreviewLength = 80

function previewComment(comment: string): string {
    const collapsed = comment.replace(/\s+/g, ' ').trim()
    if (collapsed.length <= commentPreviewLength) return collapsed
    return `${collapsed.slice(0, commentPreviewLength - 1).trimEnd()}…`
}

export function publicationClientReviewText(
    review: ClientReview,
    timeZone: string,
    locale: string
): string {
    if (review.decision === 'approved') {
        return m.review_decision_approved_note({
            name: review.reviewerName,
            date: formatProjectDate(review.decidedAt, timeZone, locale),
        })
    }
    return m.review_decision_changes_note({
        name: review.reviewerName,
        comment: previewComment(review.comment ?? ''),
    })
}

/** The decision as one muted line, with the whole comment a disclosure away. */
export function PublicationClientReviewLine({
    review,
    timeZone,
    locale,
}: {
    readonly review: ClientReview
    readonly timeZone: string
    readonly locale: string
}) {
    const comment = review.comment?.trim() ?? ''
    const truncated =
        review.decision === 'changes_requested' && comment.length > commentPreviewLength
    return (
        <div className="min-w-0 text-sm text-muted-foreground" data-client-review={review.decision}>
            <p className="line-clamp-2" dir="auto">
                {publicationClientReviewText(review, timeZone, locale)}
            </p>
            {truncated ? (
                <details className="mt-1">
                    <summary className="w-fit cursor-pointer text-xs hover:underline">
                        {m.review_decision_comment_label()}
                    </summary>
                    <p className="mt-1 whitespace-pre-line text-xs" dir="auto">
                        {comment}
                    </p>
                </details>
            ) : null}
        </div>
    )
}

/**
 * The same decision as one small mark: a check for an approval, a speech bubble
 * when somebody asked for changes. The sentence is the tooltip and the
 * accessible name, so the mark is never a colour alone.
 */
export function PublicationClientReviewMark({
    review,
    timeZone,
    locale,
}: {
    readonly review: ClientReview
    readonly timeZone: string
    readonly locale: string
}) {
    const text = publicationClientReviewText(review, timeZone, locale)
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <span
                        role="img"
                        aria-label={text}
                        data-client-review={review.decision}
                        className="relative z-10 inline-flex shrink-0 items-center text-muted-foreground"
                    />
                }>
                {review.decision === 'approved' ? (
                    <CheckIcon aria-hidden="true" />
                ) : (
                    <ChatRoundIcon aria-hidden="true" />
                )}
            </TooltipTrigger>
            <TooltipContent>
                <span className="block max-w-80" dir="auto">
                    {text}
                </span>
            </TooltipContent>
        </Tooltip>
    )
}

/** The newest decision of a set of publications, as a queue row shows it. */
export function latestClientReview(
    reviews: readonly (ClientReview | null | undefined)[]
): ClientReview | null {
    let latest: ClientReview | null = null
    for (const review of reviews) {
        if (review === null || review === undefined) continue
        if (latest === null || review.decidedAt > latest.decidedAt) latest = review
    }
    return latest
}
