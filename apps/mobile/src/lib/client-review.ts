import type { PublicationClientReview } from '@postdot/client'

/** The client decision line on the publication sheet, as pure text shaping. */

export const clientReviewCommentPreviewLength = 80

/** Collapse whitespace and cut a long reviewer comment at the preview length. */
export function clientReviewCommentPreview(comment: string): string {
    const collapsed = comment.replace(/\s+/g, ' ').trim()
    if (collapsed.length <= clientReviewCommentPreviewLength) return collapsed
    return `${collapsed.slice(0, clientReviewCommentPreviewLength - 1).trimEnd()}…`
}

/** Fill one catalog template (`{name}`, `{date}`, `{comment}`) for the review line. */
export function fillClientReviewTemplate(
    template: string,
    values: { readonly name: string; readonly date?: string; readonly comment?: string }
): string {
    return template
        .replaceAll('{name}', values.name)
        .replaceAll('{date}', values.date ?? '')
        .replaceAll('{comment}', values.comment ?? '')
}

/** Whether the full comment is longer than its preview and needs the disclosure. */
export function clientReviewCommentIsTruncated(review: PublicationClientReview): boolean {
    if (review.decision !== 'changes_requested') return false
    return (review.comment?.trim() ?? '').length > clientReviewCommentPreviewLength
}
