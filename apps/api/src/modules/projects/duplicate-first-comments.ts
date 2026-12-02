import type { PublicationFirstCommentService } from './publication-first-comment-service'

export interface DuplicatedPublicationPair {
    readonly sourcePublicationId: string
    readonly publicationId: string
}

/**
 * Copies each source publication's prepared first comment onto its duplicate. The copy goes
 * through the normal save path, so the destination's text rules still apply; a comment that the
 * new draft cannot take (another provider, already sent or cancelled) is left behind.
 */
export async function copyFirstComments(
    firstComments: Pick<PublicationFirstCommentService, 'get' | 'save'> | undefined,
    input: {
        readonly projectId: string
        readonly subjectId: string
        readonly pairs: readonly DuplicatedPublicationPair[]
    }
): Promise<number> {
    if (firstComments === undefined) return 0
    let copied = 0
    for (const pair of input.pairs) {
        const source = await firstComments.get(
            input.projectId,
            pair.sourcePublicationId,
            input.subjectId
        )
        const comment = source?.firstComment
        if (!comment || comment.state === 'cancelled') continue
        const result = await firstComments.save({
            projectId: input.projectId,
            publicationId: pair.publicationId,
            subjectId: input.subjectId,
            text: comment.text,
            delaySeconds: comment.delaySeconds,
            expectedRevision: 0,
        })
        if (result.kind !== 'not_found' && result.kind !== 'conflict') copied += 1
    }
    return copied
}
